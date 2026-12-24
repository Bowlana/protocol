// Synthetic public identities only. No signing material.
use super::*;

fn keys() -> Vec<Pubkey> {
    (1..=250u8).map(|n| Pubkey::new_from_array([n; 32]))
        .filter(Pubkey::is_on_curve).take(11).collect()
}
fn fixture() -> Receipt {
    let k = keys();
    Receipt {
        magic: TAG, match_id: [4; 32], players: [k[0], k[1]],
        terms: Terms {
            policy: Policy {
                mint: k[2], token_program: spl_token::id(), decimals: 6, sponsor: k[3], referees: [k[4], k[5], k[6]],
                destinations: [k[7], k[8], k[9]], max_lock_slots: 200,
                opening_year: 2026, opening_burn: 0,
            },
            lane: 23, entry: 500_000_000_000, accept_by: 50, refund_at: 150,
        },
        status: Status::Funded, evidence: ZERO, finalized_at: 0,
        credits: [0; 5], burned: 0, claimed: 0,
    }
}

#[test]
fn no_live_policy_or_ambiguous_decoding() {
    assert!(approved_policy().is_none());
    let r = fixture();
    assert_eq!(borsh::to_vec(&r).unwrap().len(), RECEIPT_SIZE);
    let year = Journal { magic: LEDGER, mint: r.terms.policy.mint, year: 2026, burned: 0 };
    assert_eq!(borsh::to_vec(&year).unwrap().len(), JOURNAL_SIZE);
    let mut raw = borsh::to_vec(&Action::Fund { match_id: r.match_id, terms: r.terms, epoch: 1 }).unwrap();
    raw.push(0);
    assert!(borsh::from_slice::<Action>(&raw).is_err());
}

#[test]
fn no_duplicate_or_substituted_identities() {
    let k = keys();
    let r = fixture();
    let check = |terms: Terms| validate_terms(&terms, r.match_id, r.players, 20, k[10]);
    assert!(check(r.terms).is_ok());
    let mut bad = r.terms;
    bad.policy.referees[1] = r.players[0];
    assert!(check(bad).is_err());
    assert!(validate_terms(&r.terms, ZERO, r.players, 20, k[10]).is_err());
    assert!(validate_terms(&r.terms, r.match_id, [k[0]; 2], 20, k[10]).is_err());
    assert!(check(Terms { lane: 0, ..r.terms }).is_err());
    assert!(check(Terms { entry: 1, ..r.terms }).is_err());
    assert!(check(Terms { accept_by: 19, ..r.terms }).is_err());
    assert!(check(Terms { refund_at: 221, ..r.terms }).is_err());
    assert!(check(Terms { refund_at: 50, ..r.terms }).is_err());
}

#[test]
fn same_record_cannot_be_settled_or_refunded_twice() {
    let mut r = fixture();
    let [a,b,c] = r.terms.policy.referees;
    let proof = [1; 32];
    assert!(r.decide(149, [a,a], Outcome::First, proof, 0).is_err());
    assert!(r.decide(149, [a,r.players[0]], Outcome::First, proof, 0).is_err());
    assert!(r.decide(149, [a,b], Outcome::First, ZERO, 0).is_err());
    assert!(r.timeout(149).is_err());
    assert!(r.decide(150, [b,c], Outcome::Second, proof, 0).is_err());
    r.decide(149, [b,c], Outcome::Second, proof, 0).unwrap();
    assert_eq!(r.credits, [0,995_000_000_000,3_125_000_000,1_250_000_000,0]);
    assert_eq!(r.burned, 625_000_000);
    assert!(r.timeout(150).is_err());
    assert!(r.decide(149, [a,b], Outcome::First, proof, 0).is_err());
    assert!(r.pending(1) && !r.pending(0) && !r.pending(255));
    r.claimed |= 2;
    assert!(!r.pending(1));
}

#[test]
fn refund_and_void_charge_nothing() {
    for expired in [true, false] {
        let mut r = fixture();
        let [a,b,_] = r.terms.policy.referees;
        if expired { r.timeout(150).unwrap(); }
        else { r.decide(100, [a,b], Outcome::Void, [1; 32], 0).unwrap(); }
        assert_eq!(r.credits, [r.terms.entry,r.terms.entry,0,0,0]);
        assert_eq!(r.burned, 0);
        assert!(r.timeout(151).is_err());
    }
}

#[test]
fn annual_cap_and_exact_splits() {
    assert_eq!(utc_year(1_704_067_199).unwrap(), 2023);
    assert_eq!(utc_year(1_704_067_200).unwrap(), 2024);
    assert_eq!(utc_year(1_735_689_600).unwrap(), 2025);
    let mut t = fixture().terms;
    for decimals in [0,1,3,6,9] {
        t.policy.decimals = decimals;
        let unit = scale(&t.policy).unwrap();
        let cap = ANNUAL_CAP * unit;
        for (lane, whole) in COURTS {
            t.lane = lane;
            t.entry = whole * unit;
            if decimals == 0 && whole == 1500 {
                assert!(distribution(&t, true, 0).is_err());
                continue;
            }
            for prior in [0,cap-1,cap] {
                let (credits,burn) = distribution(&t, true, prior).unwrap();
                assert_eq!(credits.iter().sum::<u64>() + burn, t.entry * 2);
                assert!(burn + prior <= cap);
                assert_eq!(credits[4] + burn, credits[3] / 2);
            }
            assert!(distribution(&t, true, cap + 1).is_err());
        }
    }
}

#[test]
fn token_program_and_extensions_are_restricted() {
    let mut m = vec![0u8;166];
    m[165] = 1;
    m.extend([18,0,64,0]); m.extend([0;64]);
    m.extend([19,0,80,0]); m.extend([0;80]);
    assert!(check_layout(&m,&TOKEN22,true).is_ok());
    assert!(check_layout(&m,&spl_token::id(),true).is_err());
    assert!(check_layout(&m[..m.len()-1],&TOKEN22,true).is_err());
    for id in [1,3,6,9,12,14,19,255] {
        let mut bad = m.clone(); bad[166] = id;
        assert!(check_layout(&bad,&TOKEN22,true).is_err());
    }
    let mut a = vec![0u8;165]; a.extend([2,7,0,0,0]);
    assert!(check_layout(&a,&TOKEN22,false).is_ok());
    a.extend([7,0,0,0]);
    assert!(check_layout(&a,&TOKEN22,false).is_err());
    let k = keys();
    let ix = token::transfer_checked(&spl_token::id(),&k[0],&k[1],&k[2],&k[3],&[],42,6).unwrap();
    assert!(route(ix.clone(),&k[0]).is_err());
    let routed = route(ix.clone(),&TOKEN22).unwrap();
    assert_eq!(routed.program_id,TOKEN22);
    assert_eq!(routed.data,ix.data);
    assert_eq!(routed.accounts,ix.accounts);
}

#[test]
fn ranked_asset_is_exact_and_funding_stays_off() {
    let mut p = fixture().terms.policy;
    assert!(!ranked_asset(&p));
    p.mint = RANKED_MINT;
    assert!(!ranked_asset(&p));
    p.token_program = TOKEN22;
    assert!(ranked_asset(&p));
    p.decimals = 9;
    assert!(!ranked_asset(&p));
    assert!(funding_policy().is_err());
}

#[test]
fn gate_starts_paused_and_rejects_stale_deposits() {
    let mut r = fixture();
    let p = r.terms.policy;
    let [a,b,c] = p.referees;
    let mut g = Gate::new();
    assert_eq!(borsh::to_vec(&g).unwrap().len(), GATE_SIZE);
    assert!(g.check(0,false).is_err());
    for bad in [vec![a],vec![a,a],vec![a,p.sponsor],vec![a,r.players[0]]] {
        assert!(g.change(&p,0,false,&bad).is_err());
    }
    g.change(&p,0,false,&[a,b]).unwrap();
    g.check(1,false).unwrap();
    assert!(g.change(&p,1,true,&[r.players[1]]).is_err());
    g.change(&p,1,true,&[p.sponsor]).unwrap();
    assert!(g.check(1,false).is_err());
    assert!(g.check(2,false).is_err());
    r.timeout(r.terms.refund_at).unwrap();
    assert!(r.pending(0) && r.pending(1));
    g.change(&p,2,false,&[b,c]).unwrap();
    assert!(g.check(1,false).is_err());
    g.check(3,false).unwrap();
    g.change(&p,3,true,&[a]).unwrap();
    assert!(approved_policy().is_none());
}
