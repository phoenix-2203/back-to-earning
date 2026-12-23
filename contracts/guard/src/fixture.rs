//! Test fixture: Blend v2 deployed from `blend-contract-sdk` 2.25.0, whose pool,
//! factory and backstop wasm are byte-identical to the contracts on Stellar
//! mainnet (pool `a41fc53d…`, factory `31328050…`, backstop `c1f4502a…`).
extern crate std;

use crate::{Guard, GuardClient};
use blend_contract_sdk::{pool, testutils::{default_reserve_config, BlendFixture}};
use soroban_sdk::{
    testutils::{Address as _, BytesN as _, Ledger},
    token::StellarAssetClient,
    vec, Address, BytesN, Env, String,
};

pub mod oracle {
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
    /// Every asset is worth $1, always fresh.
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

pub const S7: i128 = 10_000_000;
pub const M: i128 = 1_000_000 * S7;

pub struct World<'a> {
    pub env: Env,
    pub admin: Address,
    pub usdc: Address,
    pub coll: Address,
    pub blend: BlendFixture<'a>,
}

pub fn world<'a>() -> World<'a> {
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
    World { env, admin, usdc, coll, blend }
}

/// A pool with the live mainnet main-pool USDC curve (r_base 3%, r_one 4%,
/// r_two 12%, target 80%, 20% backstop take), a whale saver and a borrower who
/// takes `util_bps` of the USDC.
pub fn make_pool<'a>(w: &World<'a>, util_bps: i128, whale: i128, max_util: u32, decimals: u32) -> pool::Client<'a> {
    let env = &w.env;
    let oracle = env.register(oracle::Oracle, ());
    let id = w.blend.pool_factory.mock_all_auths().deploy(
        &w.admin,
        &String::from_str(env, "p"),
        &BytesN::<32>::random(env),
        &oracle,
        &0_2000000,
        &4,
        &1_0000000,
    );
    let p = pool::Client::new(env, &id);
    let mut c = default_reserve_config();
    c.util = 0_8000000;
    c.max_util = max_util;
    c.decimals = decimals;
    c.r_base = 0_0300000;
    c.r_one = 0_0400000;
    c.r_two = 0_1200000;
    c.r_three = 5_0000000;
    c.c_factor = 0_9500000;
    c.l_factor = 0_9500000;
    c.supply_cap = i128::MAX / 1_000_000;
    p.mock_all_auths().queue_set_reserve(&w.usdc, &c);
    p.mock_all_auths().set_reserve(&w.usdc);
    let mut cc = default_reserve_config();
    cc.c_factor = 0_9500000;
    cc.supply_cap = i128::MAX / 1_000_000;
    p.mock_all_auths().queue_set_reserve(&w.coll, &cc);
    p.mock_all_auths().set_reserve(&w.coll);
    w.blend.backstop.mock_all_auths().deposit(&w.admin, &id, &50_000_0000000);
    p.mock_all_auths().set_status(&3);
    p.mock_all_auths().update_status();
    let s = Address::generate(env);
    StellarAssetClient::new(env, &w.usdc).mock_all_auths().mint(&s, &whale);
    p.mock_all_auths().submit(&s, &s, &s, &vec![env, pool::Request { request_type: 0, address: w.usdc.clone(), amount: whale }]);
    if util_bps > 0 {
        let b = Address::generate(env);
        let borrow = whale * util_bps / 10_000;
        let coll_amt = borrow * 2 * 10i128.pow(7 - decimals);
        StellarAssetClient::new(env, &w.coll).mock_all_auths().mint(&b, &coll_amt);
        p.mock_all_auths().submit(
            &b,
            &b,
            &b,
            &vec![
                env,
                pool::Request { request_type: 2, address: w.coll.clone(), amount: coll_amt },
                pool::Request { request_type: 4, address: w.usdc.clone(), amount: borrow },
            ],
        );
    }
    p
}

pub fn guard<'a>(w: &World<'a>) -> GuardClient<'a> {
    let id = w.env.register(Guard, (vec![&w.env, w.blend.pool_factory.address.clone()],));
    GuardClient::new(&w.env, &id)
}

pub fn saver(w: &World, amount: i128) -> Address {
    let u = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.usdc).mock_all_auths().mint(&u, &amount);
    u
}

/// A saver's position in `asset` (b-tokens), supply or collateral.
pub fn position(p: &pool::Client, asset: &Address, u: &Address, collateral: bool) -> i128 {
    let idx = p.get_reserve(asset).config.index;
    let ps = p.get_positions(u);
    (if collateral { ps.collateral } else { ps.supply }).get(idx).unwrap_or(0)
}

/// What a position is worth now in the token (rounded down), as a wallet reads it before signing.
pub fn worth(p: &pool::Client, asset: &Address, u: &Address, collateral: bool) -> i128 {
    position(p, asset, u, collateral) * p.get_reserve(asset).data.b_rate / 1_000_000_000_000
}
