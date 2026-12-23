#![no_std]
//! Fairfill guarded deposit: deposit into a Blend v2 pool only if, after the
//! deposit, the pool pays at least `min_rate` to suppliers. Deposit and check
//! run in one transaction, so a refusal undoes the deposit.

use blend_contract_sdk::{pool, pool_factory};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, token, vec, Address, Env, Vec};

const S7: i128 = 10_000_000; // 7-decimal fixed point (Blend's rate units)
const S12: i128 = 1_000_000_000_000; // 12-decimal fixed point (Blend's b_rate/d_rate)

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum GuardError {
    BadAmount = 1,
    NotBlendPool = 2,
    PoolNotActive = 3,
    RateBelowMin = 4,
    BadMinRate = 5,
    LowFreeCash = 6,
    NothingToMove = 7,
    AmountChanged = 8,
}

#[contracttype]
enum Key {
    Factory,
}

#[contract]
pub struct Guard;

/// Supply rate (7 decimals, e.g. 0_0654000 = 6.54% a year) that Blend pays on
/// `reserve` right now, from the pool's own state and Blend's rate curve.
/// Rounds down so it never overstates what a lender earns.
pub fn supply_rate(reserve: &pool::Reserve, bstop_rate: u32) -> i128 {
    let c = &reserve.config;
    let d = &reserve.data;
    let supplied = d.b_supply * d.b_rate / S12;
    if supplied <= 0 {
        return 0;
    }
    let borrowed = d.d_supply * d.d_rate / S12;
    let util = borrowed * S7 / supplied; // 7 decimals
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

/// Underlying tokens in the reserve not lent out (what suppliers could withdraw now).
pub fn free_cash(reserve: &pool::Reserve) -> i128 {
    let d = &reserve.data;
    d.b_supply * d.b_rate / S12 - d.d_supply * d.d_rate / S12
}

fn require_blend_pool(e: &Env, pool: &Address) {
    let factories: Vec<Address> = e.storage().instance().get(&Key::Factory).unwrap();
    for f in factories.iter() {
        if pool_factory::Client::new(e, &f).is_pool(pool) {
            return;
        }
    }
    panic_with_error!(e, GuardError::NotBlendPool);
}

#[contractimpl]
impl Guard {
    /// `factories`: every Blend pool factory whose pools are trusted (v2 and v2.1 on mainnet).
    pub fn __constructor(e: Env, factories: Vec<Address>) {
        e.storage().instance().set(&Key::Factory, &factories);
    }

    /// Deposit `amount` of `asset` from `from` into Blend `pool` as a supply
    /// position, and fail the whole transaction unless the pool then pays at
    /// least `min_rate` (7 decimals). Returns the supply rate after the deposit.
    pub fn deposit(e: Env, from: Address, pool: Address, asset: Address, amount: i128, min_rate: i128) -> i128 {
        from.require_auth();
        if amount <= 0 {
            panic_with_error!(&e, GuardError::BadAmount);
        }
        if min_rate < 0 || min_rate > 10 * S7 {
            panic_with_error!(&e, GuardError::BadMinRate);
        }
        require_blend_pool(&e, &pool);
        let p = pool::Client::new(&e, &pool);
        let cfg = p.get_config();
        if cfg.status > 1 {
            panic_with_error!(&e, GuardError::PoolNotActive);
        }
        p.submit(&from, &from, &from, &vec![&e, pool::Request { request_type: 0, address: asset.clone(), amount }]);
        let rate = supply_rate(&p.get_reserve(&asset), cfg.bstop_rate);
        if rate < min_rate {
            panic_with_error!(&e, GuardError::RateBelowMin);
        }
        e.events().publish((symbol_short!("deposit"), from, pool), (asset, amount, rate));
        rate
    }

    /// Move exactly `amount` of `asset` from a Blend pool position into another
    /// Blend pool, in one transaction. The whole move is undone unless, after
    /// it, the new pool pays at least `min_rate` and keeps at least `min_free`
    /// of `asset` free to withdraw. `from_collateral` picks the old position;
    /// `to_collateral` picks the kind of new position (collateral or plain
    /// supply; both earn the pool's supply rate). The amount is exact because a
    /// wallet signs exact numbers: interest that accrues between signing and
    /// sending stays in the old pool as a small leftover.
    /// Returns (amount moved, new rate, free cash).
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
        let kind = if from_collateral { 3 } else { 1 };
        pool::Client::new(&e, &old_pool).submit(&from, &from, &from, &vec![&e, pool::Request { request_type: kind, address: asset.clone(), amount }]);
        let moved = tok.balance(&from) - before;
        if moved <= 0 {
            panic_with_error!(&e, GuardError::NothingToMove);
        }
        if moved != amount {
            panic_with_error!(&e, GuardError::AmountChanged);
        }
        let new_kind = if to_collateral { 2 } else { 0 };
        np.submit(&from, &from, &from, &vec![&e, pool::Request { request_type: new_kind, address: asset.clone(), amount }]);
        let r = np.get_reserve(&asset);
        let rate = supply_rate(&r, cfg.bstop_rate);
        if rate < min_rate {
            panic_with_error!(&e, GuardError::RateBelowMin);
        }
        let free = free_cash(&r);
        if free < min_free {
            panic_with_error!(&e, GuardError::LowFreeCash);
        }
        e.events().publish((symbol_short!("move"), from, old_pool, new_pool), (asset, moved, rate, free));
        (moved, rate, free)
    }

    /// The supply rate a pool pays on `asset` now (read-only helper).
    pub fn rate(e: Env, pool: Address, asset: Address) -> i128 {
        let p = pool::Client::new(&e, &pool);
        supply_rate(&p.get_reserve(&asset), p.get_config().bstop_rate)
    }
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_move;
#[cfg(test)]
mod test_mainnet;
