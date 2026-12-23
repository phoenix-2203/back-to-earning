#![cfg(test)]
extern crate std;

use crate::{test::oracle, Guard, GuardClient, GuardError};
use blend_contract_sdk::{pool, testutils::{default_reserve_config, BlendFixture}};
use soroban_sdk::{
    testutils::{Address as _, BytesN as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, String,
};

const S7: i128 = 10_000_000;
const M: i128 = 1_000_000 * S7;

struct Two<'a> {
    env: Env,
    usdc: Address,
    old: pool::Client<'a>,
    new: pool::Client<'a>,
    guard: GuardClient<'a>,
}

fn make_pool<'a>(env: &Env, blend: &BlendFixture<'a>, admin: &Address, usdc: &Address, coll: &Address, util_bps: i128, whale: i128) -> pool::Client<'a> {
    let oracle = env.register(oracle::Oracle, ());
    let id = blend.pool_factory.mock_all_auths().deploy(admin, &String::from_str(env, "p"), &BytesN::<32>::random(env), &oracle, &0_2000000, &4, &1_0000000);
    let p = pool::Client::new(env, &id);
    let mut c = default_reserve_config();
    c.util = 0_8000000; c.max_util = 0_9000000; c.r_base = 0_0300000; c.r_one = 0_0400000; c.r_two = 0_1200000; c.r_three = 5_0000000;
    c.c_factor = 0_9500000; c.l_factor = 0_9500000; c.supply_cap = i128::MAX / 1_000_000;
    p.mock_all_auths().queue_set_reserve(usdc, &c);
    p.mock_all_auths().set_reserve(usdc);
    let mut cc = default_reserve_config();
    cc.c_factor = 0_9500000; cc.supply_cap = i128::MAX / 1_000_000;
    p.mock_all_auths().queue_set_reserve(coll, &cc);
    p.mock_all_auths().set_reserve(coll);
    blend.backstop.mock_all_auths().deposit(admin, &id, &50_000_0000000);
    p.mock_all_auths().set_status(&3);
    p.mock_all_auths().update_status();
    let s = Address::generate(env);
    StellarAssetClient::new(env, usdc).mock_all_auths().mint(&s, &whale);
    p.mock_all_auths().submit(&s, &s, &s, &vec![env, pool::Request { request_type: 0, address: usdc.clone(), amount: whale }]);
    if util_bps > 0 {
        let b = Address::generate(env);
        let borrow = whale * util_bps / 10_000;
        StellarAssetClient::new(env, coll).mock_all_auths().mint(&b, &(borrow * 2));
        p.mock_all_auths().submit(&b, &b, &b, &vec![env,
            pool::Request { request_type: 2, address: coll.clone(), amount: borrow * 2 },
            pool::Request { request_type: 4, address: usdc.clone(), amount: borrow }]);
    }
    p
}

/// old pool: little borrowing, then put on ice by its admin (like Blend v2 Fixed);
/// new pool: 90% lent out (like the v2.1 main pool). `user` holds `amt` in the old pool.
fn setup<'a>(amt: i128, as_collateral: bool) -> (Two<'a>, Address) {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| { l.timestamp = 1_766_400_000; l.sequence_number = 1_000; l.min_persistent_entry_ttl = 10_000_000; l.min_temp_entry_ttl = 1_000_000; l.max_entry_ttl = 20_000_000; });
    let admin = Address::generate(&env);
    let blnd = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let usdc = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let coll = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let blend = BlendFixture::deploy(&env, &admin, &blnd, &usdc);
    let old = make_pool(&env, &blend, &admin, &usdc, &coll, 20, 9 * M);
    let new = make_pool(&env, &blend, &admin, &usdc, &coll, 9_000, 13 * M);
    let user = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mock_all_auths().mint(&user, &amt);
    old.mock_all_auths().submit(&user, &user, &user, &vec![&env, pool::Request { request_type: if as_collateral { 2 } else { 0 }, address: usdc.clone(), amount: amt }]);
    old.mock_all_auths().set_status(&2); // admin on ice: borrowing blocked, withdrawals allowed
    let guard_id = env.register(Guard, (vec![&env, blend.pool_factory.address.clone()],));
    (Two { env: env.clone(), usdc, old, new, guard: GuardClient::new(&env, &guard_id) }, user)
}

/// What a position is worth right now in the underlying token (floor), as a wallet would read it before signing.
fn worth(p: &pool::Client, usdc: &Address, u: &Address, collateral: bool) -> i128 {
    let r = p.get_reserve(usdc);
    pos(p, usdc, u, collateral) * r.data.b_rate / 1_000_000_000_000
}

fn pos(p: &pool::Client, usdc: &Address, u: &Address, collateral: bool) -> i128 {
    let idx = p.get_reserve(usdc).config.index;
    let ps = p.get_positions(u);
    (if collateral { ps.collateral } else { ps.supply }).get(idx).unwrap_or(0)
}

// M2: everything moves, old position emptied, new position filled
#[test]
fn m2_move_everything() {
    let (t, u) = setup(5_000 * S7, false);
    assert!(pos(&t.old, &t.usdc, &u, false) > 0);
    let (moved, rate, free) = t.guard.mock_all_auths().move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &worth(&t.old, &t.usdc, &u, false), &false, &false, &0, &0);
    assert!(moved >= 5_000 * S7 - 10, "moved {}", moved);
    assert!(worth(&t.old, &t.usdc, &u, false) <= 1, "at most a stroop of dust left");
    assert!(pos(&t.new, &t.usdc, &u, false) > 0);
    assert!(rate > 0 && free > 0);
    assert_eq!(TokenClient::new(&t.env, &t.usdc).balance(&u), 0, "nothing left loose in the wallet");
    assert_eq!(TokenClient::new(&t.env, &t.usdc).balance(&t.guard.address), 0);
}

// M3 and M4: a refusal on rate or on free cash undoes the withdrawal too
#[test]
fn m3_m4_refusals_undo_everything() {
    let (t, u) = setup(5_000 * S7, false);
    let old_before = pos(&t.old, &t.usdc, &u, false);
    let r = t.guard.mock_all_auths().try_move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &worth(&t.old, &t.usdc, &u, false), &false, &false, &(5 * S7), &0);
    assert_eq!(r.err().unwrap().unwrap(), GuardError::RateBelowMin.into());
    assert_eq!(pos(&t.old, &t.usdc, &u, false), old_before);
    assert_eq!(pos(&t.new, &t.usdc, &u, false), 0);
    assert_eq!(TokenClient::new(&t.env, &t.usdc).balance(&u), 0);
    let r = t.guard.mock_all_auths().try_move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &worth(&t.old, &t.usdc, &u, false), &false, &false, &0, &(100 * M));
    assert_eq!(r.err().unwrap().unwrap(), GuardError::LowFreeCash.into());
    assert_eq!(pos(&t.old, &t.usdc, &u, false), old_before);
    assert_eq!(pos(&t.new, &t.usdc, &u, false), 0);
}

// M5: a new pool on ice or frozen is refused
#[test]
fn m5_inactive_new_pool() {
    let (t, u) = setup(1_000 * S7, false);
    t.new.mock_all_auths().set_status(&2);
    let r = t.guard.mock_all_auths().try_move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &worth(&t.old, &t.usdc, &u, false), &false, &false, &0, &0);
    assert_eq!(r.err().unwrap().unwrap(), GuardError::PoolNotActive.into());
}

// M6: collateral positions move too; M7: nothing to move is refused
#[test]
fn m6_m7_collateral_and_empty() {
    let (t, u) = setup(2_500 * S7, true);
    let (moved, _, _) = t.guard.mock_all_auths().move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &worth(&t.old, &t.usdc, &u, true), &true, &true, &0, &0);
    assert!(moved >= 2_500 * S7 - 10);
    assert!(worth(&t.old, &t.usdc, &u, true) <= 1);
    let stranger = Address::generate(&t.env);
    let r = t.guard.mock_all_auths().try_move_funds(&stranger, &t.old.address, &t.new.address, &t.usdc, &worth(&t.old, &t.usdc, &stranger, false), &false, &false, &0, &0);
    assert!(r.is_err(), "an empty position must not move");
}

// M8: a pool from outside the trusted factories is refused, on either side
#[test]
fn m8_fake_pools() {
    let (t, u) = setup(1_000 * S7, false);
    let fake = Address::generate(&t.env);
    let r = t.guard.mock_all_auths().try_move_funds(&u, &fake, &t.new.address, &t.usdc, &worth(&t.old, &t.usdc, &u, false), &false, &false, &0, &0);
    assert!(r.is_err());
    let r = t.guard.mock_all_auths().try_move_funds(&u, &t.old.address, &fake, &t.usdc, &worth(&t.old, &t.usdc, &u, false), &false, &false, &0, &0);
    assert!(r.is_err());
}

// M1: one authorisation from the depositor covers withdraw, deposit and the token transfer
#[test]
fn m1_one_signature() {
    let (t, u) = setup(3_000 * S7, false);
    let amt = 3_000 * S7;
    t.env.mock_auths(&[MockAuth {
        address: &u,
        invoke: &MockAuthInvoke {
            contract: &t.guard.address,
            fn_name: "move_funds",
            args: (u.clone(), t.old.address.clone(), t.new.address.clone(), t.usdc.clone(), amt, false, false, 0i128, 0i128).into_val(&t.env),
            sub_invokes: &[
                MockAuthInvoke {
                    contract: &t.old.address,
                    fn_name: "submit",
                    args: (u.clone(), u.clone(), u.clone(), vec![&t.env, pool::Request { request_type: 1, address: t.usdc.clone(), amount: amt }]).into_val(&t.env),
                    sub_invokes: &[],
                },
                MockAuthInvoke {
                    contract: &t.new.address,
                    fn_name: "submit",
                    args: (u.clone(), u.clone(), u.clone(), vec![&t.env, pool::Request { request_type: 0, address: t.usdc.clone(), amount: amt }]).into_val(&t.env),
                    sub_invokes: &[MockAuthInvoke { contract: &t.usdc, fn_name: "transfer", args: (u.clone(), t.new.address.clone(), amt).into_val(&t.env), sub_invokes: &[] }],
                },
            ],
        },
    }]);
    let (moved, _, _) = t.guard.move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &amt, &false, &false, &0, &0);
    assert_eq!(moved, amt);
    assert_eq!(t.env.auths().len(), 1);
}


// A1: asking for more than the position holds is refused; A2: "everything" is refused
#[test]
fn a1_a2_amount_rules() {
    let (t, u) = setup(1_000 * S7, false);
    let w = worth(&t.old, &t.usdc, &u, false);
    let r = t.guard.mock_all_auths().try_move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &(w + S7), &false, &false, &0, &0);
    assert!(r.is_err(), "more than the position must be refused");
    assert_eq!(worth(&t.old, &t.usdc, &u, false), w, "nothing moved");
    let r = t.guard.mock_all_auths().try_move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &i128::MAX, &false, &false, &0, &0);
    assert_eq!(r.err().unwrap().unwrap(), GuardError::BadAmount.into());
}

// A3: the wallet signs an exact amount; the old position keeps earning for a day before
// the transaction lands; the move still matches the signature and the extra stays behind.
#[test]
fn a3_signed_exact_amount_survives_delay() {
    let (t, u) = setup(4_000 * S7, true);
    // make the old pool earn something so the position grows during the delay
    let b = Address::generate(&t.env);
    let a = worth(&t.old, &t.usdc, &u, true);
    let reqs = |amt: i128, kind: u32| vec![&t.env, pool::Request { request_type: kind, address: t.usdc.clone(), amount: amt }];
    t.env.mock_auths(&[MockAuth {
        address: &u,
        invoke: &MockAuthInvoke {
            contract: &t.guard.address,
            fn_name: "move_funds",
            args: (u.clone(), t.old.address.clone(), t.new.address.clone(), t.usdc.clone(), a, true, true, 0i128, 0i128).into_val(&t.env),
            sub_invokes: &[
                MockAuthInvoke { contract: &t.old.address, fn_name: "submit", args: (u.clone(), u.clone(), u.clone(), reqs(a, 3)).into_val(&t.env), sub_invokes: &[] },
                MockAuthInvoke {
                    contract: &t.new.address, fn_name: "submit", args: (u.clone(), u.clone(), u.clone(), reqs(a, 2)).into_val(&t.env),
                    sub_invokes: &[MockAuthInvoke { contract: &t.usdc, fn_name: "transfer", args: (u.clone(), t.new.address.clone(), a).into_val(&t.env), sub_invokes: &[] }],
                },
            ],
        },
    }]);
    let _ = b;
    t.env.ledger().with_mut(|l| l.timestamp += 86_400);
    let (moved, _, _) = t.guard.move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &a, &true, &true, &0, &0);
    assert_eq!(moved, a);
    assert_eq!(t.env.auths().len(), 1);
    let left = worth(&t.old, &t.usdc, &u, true);
    std::println!("A3: signed {} moved {} leftover after a day {}", a, moved, left);
    assert!(left >= 0 && left < S7, "leftover is the day's interest, under 1 USDC here");
    assert!(pos(&t.new, &t.usdc, &u, true) > 0, "arrives as collateral, like the old position");
}

// A4: collateral can arrive as plain supply when asked
#[test]
fn a4_collateral_to_supply() {
    let (t, u) = setup(1_500 * S7, true);
    let w = worth(&t.old, &t.usdc, &u, true);
    t.guard.mock_all_auths().move_funds(&u, &t.old.address, &t.new.address, &t.usdc, &w, &true, &false, &0, &0);
    assert!(pos(&t.new, &t.usdc, &u, false) > 0);
    assert_eq!(pos(&t.new, &t.usdc, &u, true), 0);
}
