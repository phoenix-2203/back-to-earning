//! The move: one signature, exact amounts, and undo on a poor result.
extern crate std;

use crate::fixture::*;
use crate::{GuardClient, GuardError};
use blend_contract_sdk::pool;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::TokenClient,
    vec, Address, IntoVal,
};

struct Two<'a> {
    w: World<'a>,
    old: pool::Client<'a>,
    new: pool::Client<'a>,
    g: GuardClient<'a>,
    u: Address,
}

/// Old pool: barely borrowed, then put on ice by its admin (like Blend v2 Fixed
/// on mainnet). New pool: 90% lent out (like Blend's v2.1 pool). The saver holds
/// `amt` in the old pool, as collateral or plain supply.
fn setup<'a>(amt: i128, collateral: bool) -> Two<'a> {
    let w = world();
    let old = make_pool(&w, 20, 9 * M, 0_9000000, 7);
    let new = make_pool(&w, 9_000, 13 * M, 0_9000000, 7);
    let u = saver(&w, amt);
    old.mock_all_auths().submit(&u, &u, &u, &vec![&w.env, pool::Request { request_type: if collateral { 2 } else { 0 }, address: w.usdc.clone(), amount: amt }]);
    old.mock_all_auths().set_status(&2);
    let g = guard(&w);
    Two { w, old, new, g, u }
}

fn args(t: &Two, amt: i128, from_c: bool, to_c: bool, min_rate: i128, min_free: i128) -> (Address, Address, Address, Address, i128, bool, bool, i128, i128) {
    (t.u.clone(), t.old.address.clone(), t.new.address.clone(), t.w.usdc.clone(), amt, from_c, to_c, min_rate, min_free)
}

#[test]
fn moves_the_whole_position() {
    let t = setup(5_000 * S7, false);
    let a = worth(&t.old, &t.w.usdc, &t.u, false);
    let (moved, rate, free) = t.g.mock_all_auths().move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &a, &false, &false, &0, &0);
    assert_eq!(moved, a);
    assert!(worth(&t.old, &t.w.usdc, &t.u, false) <= 1, "at most a stroop left");
    assert!(position(&t.new, &t.w.usdc, &t.u, false) > 0);
    assert!(rate > 0 && free > 0);
    assert_eq!(TokenClient::new(&t.w.env, &t.w.usdc).balance(&t.u), 0, "nothing left loose in the wallet");
    assert_eq!(TokenClient::new(&t.w.env, &t.w.usdc).balance(&t.g.address), 0, "the guard holds nothing");
}

#[test]
fn a_poor_rate_or_too_little_free_cash_undoes_everything() {
    let t = setup(5_000 * S7, false);
    let a = worth(&t.old, &t.w.usdc, &t.u, false);
    let before = position(&t.old, &t.w.usdc, &t.u, false);
    let r = t.g.mock_all_auths().try_move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &a, &false, &false, &(5 * S7), &0);
    assert_eq!(r.err().unwrap().unwrap(), GuardError::RateBelowMin.into());
    assert_eq!(position(&t.old, &t.w.usdc, &t.u, false), before);
    assert_eq!(position(&t.new, &t.w.usdc, &t.u, false), 0);
    assert_eq!(TokenClient::new(&t.w.env, &t.w.usdc).balance(&t.u), 0);
    let r = t.g.mock_all_auths().try_move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &a, &false, &false, &0, &(100 * M));
    assert_eq!(r.err().unwrap().unwrap(), GuardError::LowFreeCash.into());
    assert_eq!(position(&t.old, &t.w.usdc, &t.u, false), before);
}

#[test]
fn a_new_pool_on_ice_or_frozen_is_refused() {
    for status in [2u32, 3, 4] {
        let t = setup(1_000 * S7, false);
        t.new.mock_all_auths().set_status(&status);
        let a = worth(&t.old, &t.w.usdc, &t.u, false);
        let r = t.g.mock_all_auths().try_move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &a, &false, &false, &0, &0);
        assert_eq!(r.err().unwrap().unwrap(), GuardError::PoolNotActive.into(), "status {status}");
    }
}

#[test]
fn pools_outside_blends_factories_are_refused() {
    let t = setup(1_000 * S7, false);
    let a = worth(&t.old, &t.w.usdc, &t.u, false);
    let fake = Address::generate(&t.w.env);
    assert!(t.g.mock_all_auths().try_move_funds(&t.u, &fake, &t.new.address, &t.w.usdc, &a, &false, &false, &0, &0).is_err());
    assert!(t.g.mock_all_auths().try_move_funds(&t.u, &t.old.address, &fake, &t.w.usdc, &a, &false, &false, &0, &0).is_err());
}

#[test]
fn amount_rules() {
    let t = setup(1_000 * S7, false);
    let a = worth(&t.old, &t.w.usdc, &t.u, false);
    // more than the position: Blend pays out only what is there, so the move stops
    assert!(t.g.mock_all_auths().try_move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &(a + S7), &false, &false, &0, &0).is_err());
    assert_eq!(worth(&t.old, &t.w.usdc, &t.u, false), a, "nothing moved");
    for bad in [0i128, -1, i128::MAX] {
        let r = t.g.mock_all_auths().try_move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &bad, &false, &false, &0, &0);
        assert_eq!(r.err().unwrap().unwrap(), GuardError::BadAmount.into());
    }
    for bad in [-1i128, 10 * S7 + 1] {
        let r = t.g.mock_all_auths().try_move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &a, &false, &false, &bad, &0);
        assert_eq!(r.err().unwrap().unwrap(), GuardError::BadMinRate.into());
    }
    // someone with nothing in the old pool
    let stranger = Address::generate(&t.w.env);
    assert!(t.g.mock_all_auths().try_move_funds(&stranger, &t.old.address, &t.new.address, &t.w.usdc, &S7, &false, &false, &0, &0).is_err());
}

#[test]
fn collateral_stays_collateral_unless_asked() {
    let t = setup(2_500 * S7, true);
    let a = worth(&t.old, &t.w.usdc, &t.u, true);
    t.g.mock_all_auths().move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &a, &true, &true, &0, &0);
    assert!(position(&t.new, &t.w.usdc, &t.u, true) > 0);
    let t = setup(1_500 * S7, true);
    let a = worth(&t.old, &t.w.usdc, &t.u, true);
    t.g.mock_all_auths().move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &a, &true, &false, &0, &0);
    assert!(position(&t.new, &t.w.usdc, &t.u, false) > 0);
    assert_eq!(position(&t.new, &t.w.usdc, &t.u, true), 0);
}

/// Strict authorisation: the saver's single signed tree must cover the guard,
/// the old pool's withdrawal, the new pool's deposit and the token transfer,
/// with the exact amount. A day passes between signing and sending; the move
/// still matches the signature and the day's interest stays behind.
#[test]
fn one_signature_survives_a_day_between_signing_and_sending() {
    let t = setup(4_000 * S7, true);
    let a = worth(&t.old, &t.w.usdc, &t.u, true);
    let reqs = |kind: u32| vec![&t.w.env, pool::Request { request_type: kind, address: t.w.usdc.clone(), amount: a }];
    t.w.env.mock_auths(&[MockAuth {
        address: &t.u,
        invoke: &MockAuthInvoke {
            contract: &t.g.address,
            fn_name: "move_funds",
            args: args(&t, a, true, true, 0, 0).into_val(&t.w.env),
            sub_invokes: &[
                MockAuthInvoke { contract: &t.old.address, fn_name: "submit", args: (t.u.clone(), t.u.clone(), t.u.clone(), reqs(3)).into_val(&t.w.env), sub_invokes: &[] },
                MockAuthInvoke {
                    contract: &t.new.address,
                    fn_name: "submit",
                    args: (t.u.clone(), t.u.clone(), t.u.clone(), reqs(2)).into_val(&t.w.env),
                    sub_invokes: &[MockAuthInvoke { contract: &t.w.usdc, fn_name: "transfer", args: (t.u.clone(), t.new.address.clone(), a).into_val(&t.w.env), sub_invokes: &[] }],
                },
            ],
        },
    }]);
    t.w.env.ledger().with_mut(|l| l.timestamp += 86_400);
    let (moved, _, _) = t.g.move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &a, &true, &true, &0, &0);
    assert_eq!(moved, a);
    assert_eq!(t.w.env.auths().len(), 1, "one authorisation");
    let left = worth(&t.old, &t.w.usdc, &t.u, true);
    std::println!("signed {a}, moved {moved}, left behind after a day {left}");
    assert!(left > 0 && left < S7);
}

#[test]
fn without_the_savers_signature_nothing_moves() {
    let t = setup(1_000 * S7, false);
    let a = worth(&t.old, &t.w.usdc, &t.u, false);
    assert!(t.g.try_move_funds(&t.u, &t.old.address, &t.new.address, &t.w.usdc, &a, &false, &false, &0, &0).is_err());
    assert_eq!(worth(&t.old, &t.w.usdc, &t.u, false), a);
}
