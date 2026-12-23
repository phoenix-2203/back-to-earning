#![no_std]
//! B2E guard: move savings from one Blend pool to another in one signed
//! transaction, and undo the whole move if the new pool would pay less than
//! the saver's minimum or keep less cash free to withdraw than they asked for.
//!
//! The contract holds no funds, has no admin, no fees and no upgrade function.
//! Tokens go from the old pool to the saver's wallet and from the wallet to the
//! new pool inside the same transaction.

use blend_contract_sdk::{pool, pool_factory};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, token, vec, Address, Env, Vec,
};

const S7: i128 = 10_000_000; // 7-decimal fixed point (Blend's rate units)
const S12: i128 = 1_000_000_000_000; // 12-decimal fixed point (Blend's b_rate/d_rate)

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum GuardError {
    /// Amount not above zero, `i128::MAX`, or a negative free-cash minimum.
    BadAmount = 1,
    /// A pool that none of the trusted Blend factories deployed.
    NotBlendPool = 2,
    /// The new pool is on ice or frozen.
    PoolNotActive = 3,
    /// After the move, the new pool would pay less than `min_rate`.
    RateBelowMin = 4,
    /// `min_rate` outside 0..=1000% a year.
    BadMinRate = 5,
    /// After the move, less than `min_free` would be free to withdraw.
    LowFreeCash = 6,
    /// The withdrawal returned nothing.
    NothingToMove = 7,
    /// The withdrawal returned a different amount from the one signed.
    AmountChanged = 8,
}

#[contracttype]
enum Key {
    Factories,
}

#[contract]
pub struct Guard;

/// Supply rate (7 decimals: 0_0654000 = 6.54% a year) that a Blend v2 reserve
/// pays now, from the pool's own state and Blend's rate curve
/// (`pool/src/pool/interest.rs`), minus the backstop's share. Rounds down, so
/// it never overstates what a saver earns.
pub fn supply_rate(reserve: &pool::Reserve, bstop_rate: u32) -> i128 {
    let c = &reserve.config;
    let d = &reserve.data;
    let supplied = d.b_supply * d.b_rate / S12;
    if supplied <= 0 {
        return 0;
    }
    let borrowed = d.d_supply * d.d_rate / S12;
    let util = borrowed * S7 / supplied;
    let target = c.util as i128;
    let (rb, r1, r2, r3) = (c.r_base as i128, c.r_one as i128, c.r_two as i128, c.r_three as i128);
    let ir_mod = d.ir_mod;
    let borrow_rate = if util <= target {
        (util * S7 / target * r1 / S7 + rb) * ir_mod / S7
    } else if util <= 9_500_000 {
        ((util - target) * S7 / (9_500_000 - target) * r2 / S7 + r1 + rb) * ir_mod / S7
    } else {
        (util - 9_500_000) * S7 / 500_000 * r3 / S7 + (r2 + r1 + rb) * ir_mod / S7
    };
    borrow_rate * util / S7 * (S7 - bstop_rate as i128) / S7
}

/// Tokens in the reserve not lent out: what savers could withdraw right now.
pub fn free_cash(reserve: &pool::Reserve) -> i128 {
    let d = &reserve.data;
    d.b_supply * d.b_rate / S12 - d.d_supply * d.d_rate / S12
}

fn require_blend_pool(e: &Env, pool: &Address) {
    let factories: Vec<Address> = e.storage().instance().get(&Key::Factories).unwrap();
    for f in factories.iter() {
        if pool_factory::Client::new(e, &f).is_pool(pool) {
            return;
        }
    }
    panic_with_error!(e, GuardError::NotBlendPool);
}

#[contractimpl]
impl Guard {
    /// `factories`: every Blend pool factory whose pools are trusted
    /// (on mainnet, v2 and v2.1).
    pub fn __constructor(e: Env, factories: Vec<Address>) {
        e.storage().instance().set(&Key::Factories, &factories);
    }

    /// Move exactly `amount` of `asset` from `old_pool` to `new_pool`.
    ///
    /// The whole move is undone unless, after it, `new_pool` pays at least
    /// `min_rate` (7 decimals, a year) and keeps at least `min_free` of `asset`
    /// free to withdraw. `from_collateral` picks the old position; `to_collateral`
    /// picks the new one (both earn the pool's supply rate; collateral can also
    /// back a loan). The amount is exact because a wallet signs exact numbers:
    /// interest earned between signing and sending stays in the old pool.
    ///
    /// Returns (amount moved, new pool's supply rate, free cash after).
    pub fn move_funds(
        e: Env,
        from: Address,
        old_pool: Address,
        new_pool: Address,
        asset: Address,
        amount: i128,
        from_collateral: bool,
        to_collateral: bool,
        min_rate: i128,
        min_free: i128,
    ) -> (i128, i128, i128) {
        from.require_auth();
        if amount <= 0 || amount == i128::MAX || min_free < 0 {
            panic_with_error!(&e, GuardError::BadAmount);
        }
        if min_rate < 0 || min_rate > 10 * S7 {
            panic_with_error!(&e, GuardError::BadMinRate);
        }
        require_blend_pool(&e, &old_pool);
        require_blend_pool(&e, &new_pool);
        let np = pool::Client::new(&e, &new_pool);
        let cfg = np.get_config();
        if cfg.status > 1 {
            panic_with_error!(&e, GuardError::PoolNotActive);
        }
        let tok = token::Client::new(&e, &asset);
        let before = tok.balance(&from);
        let withdraw = if from_collateral { 3 } else { 1 };
        pool::Client::new(&e, &old_pool).submit(
            &from,
            &from,
            &from,
            &vec![&e, pool::Request { request_type: withdraw, address: asset.clone(), amount }],
        );
        let moved = tok.balance(&from) - before;
        if moved <= 0 {
            panic_with_error!(&e, GuardError::NothingToMove);
        }
        if moved != amount {
            panic_with_error!(&e, GuardError::AmountChanged);
        }
        let supply = if to_collateral { 2 } else { 0 };
        np.submit(&from, &from, &from, &vec![&e, pool::Request { request_type: supply, address: asset.clone(), amount }]);
        let r = np.get_reserve(&asset);
        let rate = supply_rate(&r, cfg.bstop_rate);
        if rate < min_rate {
            panic_with_error!(&e, GuardError::RateBelowMin);
        }
        let free = free_cash(&r);
        if free < min_free {
            panic_with_error!(&e, GuardError::LowFreeCash);
        }
        #[allow(deprecated)]
        e.events().publish((symbol_short!("move"), from, old_pool, new_pool), (asset, amount, rate, free));
        (amount, rate, free)
    }

    /// The supply rate a pool pays on `asset` now (read-only).
    pub fn rate(e: Env, pool: Address, asset: Address) -> i128 {
        let p = pool::Client::new(&e, &pool);
        supply_rate(&p.get_reserve(&asset), p.get_config().bstop_rate)
    }

    /// Tokens of `asset` free to withdraw from a pool now (read-only).
    pub fn free(e: Env, pool: Address, asset: Address) -> i128 {
        free_cash(&pool::Client::new(&e, &pool).get_reserve(&asset))
    }

    /// The trusted Blend factories (read-only).
    pub fn factories(e: Env) -> Vec<Address> {
        e.storage().instance().get(&Key::Factories).unwrap()
    }
}

#[cfg(test)]
mod test_rate;
#[cfg(test)]
mod test_move;
#[cfg(test)]
mod test_mainnet;
#[cfg(test)]
mod fixture;
