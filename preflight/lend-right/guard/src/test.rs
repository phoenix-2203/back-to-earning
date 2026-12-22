#![cfg(test)]
extern crate std;

use crate::{supply_rate, Guard, GuardClient, GuardError};
use blend_contract_sdk::{pool, testutils::{default_reserve_config, BlendFixture}};
use soroban_sdk::{
    testutils::{Address as _, BytesN as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, String,
};

pub(crate) mod oracle {
    use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};
    #[contracttype]
    pub enum Asset {
        Stellar(Address),
        Other(Symbol),
    }
    #[contracttype]
    pub struct PriceData {
        pub price: i128,
        pub timestamp: u64,
    }
    #[contract]
    pub struct Oracle;
    #[contractimpl]
    impl Oracle {
        pub fn decimals(_e: Env) -> u32 {
            7
        }
        pub fn lastprice(e: Env, _a: Asset) -> Option<PriceData> {
            Some(PriceData { price: 1_0000000, timestamp: e.ledger().timestamp() })
        }
    }
}

const S7: i128 = 10_000_000;

struct Fx<'a> {
    env: Env,
    usdc: Address,
    coll: Address,
    pool: pool::Client<'a>,
    guard: GuardClient<'a>,
    admin: Address,
}

/// Deterministic Blend v2 deployment (mainnet-identical wasm) with a USDC reserve
/// using the live mainnet main pool's rate settings, a collateral reserve,
/// a whale supplier and a borrower that sets utilisation to `util_bps`.
fn setup<'a>(util_bps: i128, whale: i128) -> Fx<'a> {
    setup_with(util_bps, whale, 0_9000000, 7)
}

fn setup_with<'a>(util_bps: i128, whale: i128, max_util: u32, decimals: u32) -> Fx<'a> {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| {
        l.timestamp = 1_766_400_000;
        l.sequence_number = 1_000;
        l.min_persistent_entry_ttl = 10_000_000;
        l.min_temp_entry_ttl = 1_000_000;
        l.max_entry_ttl = 20_000_000;
    });
    let admin = Address::generate(&env);
    let blnd = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let usdc = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let coll = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let blend = BlendFixture::deploy(&env, &admin, &blnd, &usdc);
    let oracle = env.register(oracle::Oracle, ());
    let pool_id = blend.pool_factory.mock_all_auths().deploy(
        &admin,
        &String::from_str(&env, "main"),
        &BytesN::<32>::random(&env),
        &oracle,
        &0_2000000, // 20% backstop take, as on mainnet
        &4,
        &1_0000000,
    );
    let pool = pool::Client::new(&env, &pool_id);
    // live mainnet main-pool USDC curve: r_base 3%, r_one 4%, r_two 12%, target 80%
    let mut c = default_reserve_config();
    c.util = 0_8000000;
    c.max_util = max_util;
    c.decimals = decimals;
    c.supply_cap = i128::MAX / 1_000_000;
    c.r_base = 0_0300000;
    c.r_one = 0_0400000;
    c.r_two = 0_1200000;
    c.r_three = 5_0000000;
    c.c_factor = 0_9500000;
    c.l_factor = 0_9500000;
    pool.mock_all_auths().queue_set_reserve(&usdc, &c);
    pool.mock_all_auths().set_reserve(&usdc);
    let mut cc = default_reserve_config();
    cc.c_factor = 0_9500000;
    cc.supply_cap = i128::MAX / 1_000_000;
    pool.mock_all_auths().queue_set_reserve(&coll, &cc);
    pool.mock_all_auths().set_reserve(&coll);
    blend.backstop.mock_all_auths().deposit(&admin, &pool_id, &50_000_0000000);
    pool.mock_all_auths().set_status(&3);
    assert_eq!(pool.mock_all_auths().update_status(), 1);

    let s = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mock_all_auths().mint(&s, &whale);
    pool.mock_all_auths().submit(&s, &s, &s, &vec![&env, pool::Request { request_type: 0, address: usdc.clone(), amount: whale }]);
    if util_bps > 0 {
        let b = Address::generate(&env);
        let borrow = whale * util_bps / 10_000;
        let coll_amt = borrow * 2 * 10i128.pow(7 - decimals);
        StellarAssetClient::new(&env, &coll).mock_all_auths().mint(&b, &coll_amt);
        pool.mock_all_auths().submit(
            &b,
            &b,
            &b,
            &vec![
                &env,
                pool::Request { request_type: 2, address: coll.clone(), amount: coll_amt },
                pool::Request { request_type: 4, address: usdc.clone(), amount: borrow },
            ],
        );
    }
    let factory = blend.pool_factory.address.clone();
    let guard_id = env.register(Guard, (vec![&env, factory],));
    Fx { env: env.clone(), usdc, coll, pool, guard: GuardClient::new(&env, &guard_id), admin }
}

fn user(f: &Fx, amount: i128) -> Address {
    let u = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.usdc).mock_all_auths().mint(&u, &amount);
    u
}

fn usdc_pos(f: &Fx, u: &Address) -> i128 {
    let idx = f.pool.get_reserve(&f.usdc).config.index;
    f.pool.get_positions(u).supply.get(idx).unwrap_or(0)
}

const M: i128 = 1_000_000 * S7; // 1M USDC (7 decimals)

// P3 acceptance and P2 refusal-rolls-back
#[test]
fn p2_p3_accept_and_refuse() {
    let f = setup(9_000, 13 * M);
    let amt = 1_000 * S7;
    let u = user(&f, amt);
    let before = f.guard.rate(&f.pool.address, &f.usdc);
    let r = f.guard.mock_all_auths().try_deposit(&u, &f.pool.address, &f.usdc, &amt, &(before + S7 / 100));
    assert_eq!(r.err().unwrap().unwrap(), GuardError::RateBelowMin.into());
    assert_eq!(TokenClient::new(&f.env, &f.usdc).balance(&u), amt, "refusal must leave the tokens");
    assert_eq!(usdc_pos(&f, &u), 0, "refusal must leave no position");
    let rate = f.guard.mock_all_auths().deposit(&u, &f.pool.address, &f.usdc, &amt, &(before / 2));
    assert!(rate > 0 && rate <= before);
    assert_eq!(TokenClient::new(&f.env, &f.usdc).balance(&u), 0);
    assert!(usdc_pos(&f, &u) > 0);
}

// P1: one authorisation by the depositor covers guard -> pool.submit -> token.transfer
#[test]
fn p1_single_signature_strict() {
    let f = setup(8_500, 10 * M);
    let amt = 500 * S7;
    let u = user(&f, amt);
    let reqs = vec![&f.env, pool::Request { request_type: 0, address: f.usdc.clone(), amount: amt }];
    f.env.mock_auths(&[MockAuth {
        address: &u,
        invoke: &MockAuthInvoke {
            contract: &f.guard.address,
            fn_name: "deposit",
            args: (u.clone(), f.pool.address.clone(), f.usdc.clone(), amt, 0i128).into_val(&f.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &f.pool.address,
                fn_name: "submit",
                args: (u.clone(), u.clone(), u.clone(), reqs.clone()).into_val(&f.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &f.usdc,
                    fn_name: "transfer",
                    args: (u.clone(), f.pool.address.clone(), amt).into_val(&f.env),
                    sub_invokes: &[],
                }],
            }],
        },
    }]);
    f.guard.deposit(&u, &f.pool.address, &f.usdc, &amt, &0);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1, "exactly one authorisation: {:?}", auths);
    assert_eq!(auths[0].0, u);
    assert!(usdc_pos(&f, &u) > 0);
}

// P1 negative: without the depositor's authorisation nothing happens
#[test]
fn p1_no_auth_fails() {
    let f = setup(8_500, 10 * M);
    let amt = 500 * S7;
    let u = user(&f, amt);
    let r = f.guard.try_deposit(&u, &f.pool.address, &f.usdc, &amt, &0);
    assert!(r.is_err());
    assert_eq!(TokenClient::new(&f.env, &f.usdc).balance(&u), amt);
}

// P4: pools on ice or frozen are refused whatever the rate
#[test]
fn p4_inactive_pool_refused() {
    for status in [2u32, 3, 4] {
        let f = setup(9_000, 10 * M);
        f.pool.mock_all_auths().set_status(&status);
        let u = user(&f, 100 * S7);
        let r = f.guard.mock_all_auths().try_deposit(&u, &f.pool.address, &f.usdc, &(100 * S7), &0);
        assert_eq!(r.err().unwrap().unwrap(), GuardError::PoolNotActive.into(), "status {}", status);
    }
}

// P5: an address that Blend's factory did not deploy is refused, even a real Blend pool wasm
#[test]
fn p5_fake_pool_refused() {
    let f = setup(5_000, 10 * M);
    f.env.mock_all_auths_allowing_non_root_auth();
    let fake = f.env.register(pool::WASM, (
        f.admin.clone(), String::from_str(&f.env, "fake"), f.coll.clone(), 0_2000000u32, 4u32, 1_0000000i128,
        Address::generate(&f.env), Address::generate(&f.env),
    ));
    let u = user(&f, 100 * S7);
    let r = f.guard.mock_all_auths().try_deposit(&u, &fake, &f.usdc, &(100 * S7), &0);
    assert_eq!(r.err().unwrap().unwrap(), GuardError::NotBlendPool.into());
}

// P7: bad inputs, and a minimum exactly equal to the rate is accepted
#[test]
fn p7_edges() {
    let f = setup(9_000, 13 * M);
    let u = user(&f, 100 * S7);
    for a in [0i128, -1] {
        let r = f.guard.mock_all_auths().try_deposit(&u, &f.pool.address, &f.usdc, &a, &0);
        assert_eq!(r.err().unwrap().unwrap(), GuardError::BadAmount.into());
    }
    for m in [-1i128, 10 * S7 + 1] {
        let r = f.guard.mock_all_auths().try_deposit(&u, &f.pool.address, &f.usdc, &(100 * S7), &m);
        assert_eq!(r.err().unwrap().unwrap(), GuardError::BadMinRate.into());
    }
    let g = setup(9_000, 13 * M);
    let ug = user(&g, 100 * S7);
    let exact = g.guard.mock_all_auths().deposit(&ug, &g.pool.address, &g.usdc, &(100 * S7), &0);
    let h = setup(9_000, 13 * M);
    let uh = user(&h, 100 * S7);
    assert_eq!(h.guard.mock_all_auths().deposit(&uh, &h.pool.address, &h.usdc, &(100 * S7), &exact), exact);
    let k = setup(9_000, 13 * M);
    let uk = user(&k, 100 * S7);
    let r = k.guard.mock_all_auths().try_deposit(&uk, &k.pool.address, &k.usdc, &(100 * S7), &(exact + 1));
    assert_eq!(r.err().unwrap().unwrap(), GuardError::RateBelowMin.into());
}

// P6: the guard's rate matches what suppliers actually earn over the next hour
#[test]
fn p6_rate_matches_realised_interest() {
    let mut seed: u64 = 0x5eed_f00d;
    let mut next = |m: u64| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) % m
    };
    let mut worst: f64 = 0.0;
    let mut checked = 0;
    for case in 0..40 {
        let util = 500 + next(8_400) as i128; // 5% .. 89%
        let whale = (1 + next(20) as i128) * M;
        let f = setup(util, whale);
        let drift = next(30 * 86_400);
        f.env.ledger().with_mut(|l| l.timestamp += drift);
        let amt = (1 + next(2_000_000) as i128) * S7;
        let u = user(&f, amt);
        let predicted = f.guard.mock_all_auths().deposit(&u, &f.pool.address, &f.usdc, &amt, &0);
        let b0 = f.pool.get_reserve(&f.usdc).data.b_rate;
        f.env.ledger().with_mut(|l| l.timestamp += 3_600);
        let b1 = f.pool.get_reserve(&f.usdc).data.b_rate;
        let realised = ((b1 - b0) as f64 / b0 as f64) * (31_536_000.0 / 3_600.0);
        let p = predicted as f64 / S7 as f64;
        if p > 0.001 {
            checked += 1;
            let err = ((realised - p) / p).abs();
            worst = worst.max(err);
            assert!(err < 0.01, "case {} util {} drift {} amt {}: predicted {:.6} realised {:.6} err {:.4}", case, util, drift, amt, p, realised, err);
        }
    }
    std::println!("P6: {} cases checked, worst relative error {:.5}", checked, worst);
}

// the formula reproduces the live mainnet example (13.79M supplied, 12.38M borrowed -> 6.54%)
#[test]
fn formula_matches_mainnet_example() {
    let env = Env::default();
    let mut c = default_reserve_config();
    c.util = 0_8000000;
    c.r_base = 0_0300000;
    c.r_one = 0_0400000;
    c.r_two = 0_1200000;
    let r = pool::Reserve {
        asset: Address::generate(&env),
        config: c,
        data: pool::ReserveData {
            b_rate: 1_000_000_000_000,
            b_supply: 13_792_462 * S7,
            backstop_credit: 0,
            d_rate: 1_000_000_000_000,
            d_supply: 12_383_304 * S7,
            ir_mod: 6_138_999,
            last_time: 0,
        },
        scalar: S7,
    };
    let rate = supply_rate(&r, 0_2000000);
    assert!((rate - 0_0654000).abs() < 0_0002000, "got {}", rate);
}


// ---- adversarial fuzz: hunts for any state where the guard overstates the rate ----
#[test]
fn adv_never_overstates_and_is_accurate() {
    let mut seed: u64 = 0xbad_c0ffee;
    let mut next = |m: u64| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) % m
    };
    let (mut worst_rel, mut worst_abs, mut n) = (0f64, 0f64, 0);
    for case in 0..150 {
        let max_util = if next(2) == 0 { 0_9000000u32 } else { 0_9500000 };
        let cap = (max_util as i128) / 1_000 - 50; // bps, stay just under max_util
        let util = next(cap as u64) as i128;
        let decimals = if next(3) == 0 { 6 } else { 7 };
        let whale = (1 + next(1_000) as i128) * 10_000 * S7;
        let f = setup_with(util, whale, max_util, decimals);
        let drift = next(365 * 86_400);
        f.env.ledger().with_mut(|l| l.timestamp += drift);
        let amt = match next(4) { 0 => 1 + next(100) as i128, 1 => (1 + next(1_000) as i128) * S7, 2 => (1 + next(10_000_000) as i128) * S7, _ => whale * (1 + next(5) as i128) };
        let u = user(&f, amt);
        let predicted = f.guard.mock_all_auths().deposit(&u, &f.pool.address, &f.usdc, &amt, &0);
        let b0 = f.pool.get_reserve(&f.usdc).data.b_rate;
        f.env.ledger().with_mut(|l| l.timestamp += 600);
        let b1 = f.pool.get_reserve(&f.usdc).data.b_rate;
        let realised = ((b1 - b0) as f64 / b0 as f64) * (31_536_000.0 / 600.0);
        let p = predicted as f64 / S7 as f64;
        let abs = (realised - p).abs();
        // b_rate has 12 decimals: over 600 s its resolution is ~5.3e-5 a year
        let tol = 1e-4 + 0.005 * realised.abs();
        assert!(p <= realised + tol, "OVERSTATES case {} util {} drift {} amt {} dec {}: predicted {:.7} realised {:.7}", case, util, drift, amt, decimals, p, realised);
        assert!(abs <= tol, "INACCURATE case {} util {} drift {} amt {}: predicted {:.7} realised {:.7}", case, util, drift, amt, p, realised);
        worst_abs = worst_abs.max(abs);
        if realised > 0.001 { worst_rel = worst_rel.max(abs / realised); }
        assert_eq!(TokenClient::new(&f.env, &f.usdc).balance(&f.guard.address), 0, "guard must never hold funds");
        n += 1;
    }
    std::println!("ADV: {} cases, worst abs error {:.7} (rate units), worst rel error {:.5}", n, worst_abs, worst_rel);
}

#[test]
fn adv_huge_pool_no_overflow() {
    let f = setup(8_900, 1_000_000_000 * S7 * 1_000); // 1 trillion
    let u = user(&f, 1_000_000_000 * S7);
    let r = f.guard.mock_all_auths().deposit(&u, &f.pool.address, &f.usdc, &(1_000_000_000 * S7), &0);
    assert!(r > 0);
}

#[test]
fn adv_tiny_deposit_and_empty_borrow_side() {
    let f = setup(0, 10 * M);
    let u = user(&f, 1);
    assert_eq!(f.guard.mock_all_auths().deposit(&u, &f.pool.address, &f.usdc, &1, &0), 0);
    let u2 = user(&f, 100 * S7);
    let r = f.guard.mock_all_auths().try_deposit(&u2, &f.pool.address, &f.usdc, &(100 * S7), &1);
    assert_eq!(r.err().unwrap().unwrap(), GuardError::RateBelowMin.into(), "a pool with no borrowers pays nothing");
}
