//! The guard's rate against what savers actually earn in Blend's own code.
extern crate std;

use crate::fixture::*;
use crate::supply_rate;
use blend_contract_sdk::{pool, testutils::default_reserve_config};
use soroban_sdk::{testutils::{Address as _, Ledger}, token::TokenClient, vec, Address, Env};

/// Reproduces the live mainnet example: Blend's main pool, 13,792,462 USDC
/// supplied and 12,383,304 borrowed on 22 Dec 2026, paid about 6.54% (an index
/// read 10 minutes apart on mainnet gave 6.53%).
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

/// The same four vectors are asserted in the web app's tests (app/test/b2e.test.js),
/// so the page and the contract compute identical rates.
#[test]
fn parity_vectors() {
    let env = Env::default();
    let mut c = default_reserve_config();
    c.util = 0_8000000;
    c.r_base = 0_0300000;
    c.r_one = 0_0400000;
    c.r_two = 0_1200000;
    c.r_three = 5_0000000;
    for (supplied, borrowed, ir_mod, bstop, want) in [
        (13_792_462i128, 12_383_304i128, 6_138_999i128, 0_2000000u32, 653_763i128),
        (9_475_846, 20_445, 1_000_000, 0_2000000, 51),
        (1_000_000, 500_000, 10_000_000, 0_1000000, 247_500),
        (1_000_000, 970_000, 10_000_000, 0_2000000, 16_994_400),
    ] {
        let r = pool::Reserve {
            asset: Address::generate(&env),
            config: c.clone(),
            data: pool::ReserveData { b_rate: 1_000_000_000_000, b_supply: supplied * S7, backstop_credit: 0, d_rate: 1_000_000_000_000, d_supply: borrowed * S7, ir_mod, last_time: 0 },
            scalar: S7,
        };
        assert_eq!(supply_rate(&r, bstop), want, "{supplied} {borrowed} {ir_mod} {bstop}");
    }
}

/// Over random pool states (utilisation 0–94%, rate modifier drifted up to a
/// year, 6- and 7-decimal tokens, deposits from a stroop to 5x the pool), the
/// guard's rate is compared with the interest the pool then pays over 10
/// minutes. It must never overstate it beyond Blend's own index resolution.
#[test]
fn never_overstates_and_is_accurate() {
    let mut seed: u64 = 0xbad_c0ffee;
    let mut next = |m: u64| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) % m
    };
    let (mut worst_abs, mut cases) = (0f64, 0);
    for case in 0..150 {
        let max_util = if next(2) == 0 { 0_9000000u32 } else { 0_9500000 };
        let util = next(((max_util as i128) / 1_000 - 50) as u64) as i128;
        let decimals = if next(3) == 0 { 6 } else { 7 };
        let whale = (1 + next(1_000) as i128) * 10_000 * S7;
        let w = world();
        let p = make_pool(&w, util, whale, max_util, decimals);
        let g = guard(&w);
        w.env.ledger().with_mut(|l| l.timestamp += next(365 * 86_400));
        let amt = match next(4) {
            0 => 1 + next(100) as i128,
            1 => (1 + next(1_000) as i128) * S7,
            2 => (1 + next(10_000_000) as i128) * S7,
            _ => whale * (1 + next(5) as i128),
        };
        let u = saver(&w, amt);
        p.mock_all_auths().submit(&u, &u, &u, &vec![&w.env, pool::Request { request_type: 2, address: w.usdc.clone(), amount: amt }]);
        let predicted = g.rate(&p.address, &w.usdc) as f64 / S7 as f64;
        let b0 = p.get_reserve(&w.usdc).data.b_rate;
        w.env.ledger().with_mut(|l| l.timestamp += 600);
        let b1 = p.get_reserve(&w.usdc).data.b_rate;
        let realised = ((b1 - b0) as f64 / b0 as f64) * (31_536_000.0 / 600.0);
        // b_rate has 12 decimals: over 600 s its resolution is about 5.3e-5 a year
        let tol = 1e-4 + 0.005 * realised.abs();
        assert!(predicted <= realised + tol, "OVERSTATES case {case}: predicted {predicted:.7} realised {realised:.7}");
        assert!((realised - predicted).abs() <= tol, "INACCURATE case {case}: predicted {predicted:.7} realised {realised:.7}");
        worst_abs = worst_abs.max((realised - predicted).abs());
        assert_eq!(TokenClient::new(&w.env, &w.usdc).balance(&g.address), 0);
        cases += 1;
    }
    std::println!("rate check: {cases} pool states, largest error {worst_abs:.7} a year");
}

#[test]
fn huge_pool_no_overflow_and_empty_pool_pays_nothing() {
    let w = world();
    let big = make_pool(&w, 8_900, 1_000_000_000 * S7 * 1_000, 0_9000000, 7);
    let empty = make_pool(&w, 0, 10 * M, 0_9000000, 7);
    let g = guard(&w);
    assert!(g.rate(&big.address, &w.usdc) > 0);
    assert_eq!(g.rate(&empty.address, &w.usdc), 0);
    assert_eq!(g.free(&empty.address, &w.usdc), 10 * M);
}
