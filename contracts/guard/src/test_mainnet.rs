#![cfg(test)]
//! Runs `move_funds` on a copy of real Stellar mainnet state (ledger entries
//! fetched from public RPC): the real Blend v2 Fixed pool, the real v2.1 pool,
//! both real factories, the real USDC contract and a real depositor's position
//! and trustline. No transaction is sent; no funds move on any network.
extern crate std;
use std::{boxed::Box, string::String as StdString, vec::Vec as StdVec};

use crate::{Guard, GuardClient, GuardError};
use soroban_ledger_snapshot::LedgerSnapshot;
use blend_contract_sdk::pool;
use soroban_sdk::{
    testutils::Ledger,
    token::TokenClient,
    vec, xdr::{LedgerEntry, LedgerKey, Limits, ReadXdr}, Address, Env, String,
};

const OLD: &str = "CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD";
const NEW: &str = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
const USDC: &str = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const F2: &str = "CDSYOAVXFY7SM5S64IZPPPYB4GVGGLMQVFREPSQQEZVIWXX5R23G4QSU";
const F21: &str = "CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL";

fn mainnet_env() -> (Env, StdString) {
    let raw: serde_json::Value = serde_json::from_str(include_str!("../mainnet_snapshot.json")).unwrap();
    let seq = raw["sequence"].as_u64().unwrap() as u32;
    let mut entries = StdVec::new();
    for e in raw["entries"].as_array().unwrap() {
        let k = LedgerKey::from_xdr_base64(e["key"].as_str().unwrap(), Limits::none()).unwrap();
        let v = LedgerEntry::from_xdr_base64(e["entry"].as_str().unwrap(), Limits::none()).unwrap();
        let live = e["live_until"].as_u64().map(|x| x as u32);
        entries.push((Box::new(k), (Box::new(v), live)));
    }
    let snap = LedgerSnapshot {
        protocol_version: 25,
        sequence_number: seq,
        timestamp: raw["timestamp"].as_u64().unwrap(),
        network_id: [0u8; 32],
        base_reserve: 5_000_000,
        min_persistent_entry_ttl: 2_073_600,
        min_temp_entry_ttl: 17_280,
        max_entry_ttl: 3_110_400,
        ledger_entries: entries,
    };
    let env = Env::from_ledger_snapshot(snap);
    env.cost_estimate().budget().reset_unlimited();
    (env, raw["holder"].as_str().unwrap().into())
}

fn addr(env: &Env, s: &str) -> Address {
    Address::from_string(&String::from_str(env, s))
}

fn worth(p: &pool::Client, usdc: &Address, u: &Address) -> i128 {
    let r = p.get_reserve(usdc);
    p.get_positions(u).collateral.get(r.config.index).unwrap_or(0) * r.data.b_rate / 1_000_000_000_000
}

fn coll(env: &Env, p: &pool::Client, usdc: &Address, u: &Address) -> i128 {
    let idx = p.get_reserve(usdc).config.index;
    p.get_positions(u).collateral.get(idx).unwrap_or(0)
}

#[test]
fn mainnet_state_move_real_depositor() {
    let (env, h) = mainnet_env();
    let (old, new, usdc, holder) = (addr(&env, OLD), addr(&env, NEW), addr(&env, USDC), addr(&env, &h));
    let guard = GuardClient::new(&env, &env.register(Guard, (vec![&env, addr(&env, F2), addr(&env, F21)],)));
    let po = pool::Client::new(&env, &old);
    let pn = pool::Client::new(&env, &new);
    let before = coll(&env, &po, &usdc, &holder);
    assert!(before > 0, "the real depositor has a position");
    let wallet0 = TokenClient::new(&env, &usdc).balance(&holder);
    std::println!("real depositor {} : old-pool collateral b-tokens {}, wallet USDC {}", h, before, wallet0);

    // refusal 1: demand 50% a year -> everything undone
    let r = guard.mock_all_auths().try_move_funds(&holder, &old, &new, &usdc, &worth(&po, &usdc, &holder), &true, &true, &5_000_000, &0);
    assert_eq!(r.err().unwrap().unwrap(), GuardError::RateBelowMin.into());
    assert_eq!(coll(&env, &po, &usdc, &holder), before);
    assert_eq!(TokenClient::new(&env, &usdc).balance(&holder), wallet0);

    // refusal 2: demand more free cash than the new pool has -> everything undone
    let r = guard.mock_all_auths().try_move_funds(&holder, &old, &new, &usdc, &worth(&po, &usdc, &holder), &true, &true, &0, &(1_000_000_000 * 10_000_000));
    assert_eq!(r.err().unwrap().unwrap(), GuardError::LowFreeCash.into());
    assert_eq!(coll(&env, &po, &usdc, &holder), before);

    // the move, one authorisation by the depositor
    let (moved, rate, free) = guard.mock_all_auths().move_funds(&holder, &old, &new, &usdc, &worth(&po, &usdc, &holder), &true, &true, &0, &0);
    let auths = env.auths();
    assert_eq!(auths.len(), 1, "one authorisation");
    std::println!("moved {} USDC (7dp); new-pool supply rate {:.4}%; free USDC after {:.0}", moved, rate as f64 / 1e5, free as f64 / 1e7);
    assert!(worth(&po, &usdc, &holder) <= 1, "at most a stroop left");
    let idx = pn.get_reserve(&usdc).config.index;
    assert!(pn.get_positions(&holder).collateral.get(idx).unwrap_or(0) > 0, "arrives as collateral, like the old position");
    assert_eq!(TokenClient::new(&env, &usdc).balance(&holder), wallet0, "nothing left loose");
}
