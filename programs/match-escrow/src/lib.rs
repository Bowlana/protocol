//! SPL Token escrow review candidate. Asset pinned. No funding policy or deployment.
use borsh::{BorshDeserialize, BorshSerialize};
use solana_program::{
    account_info::AccountInfo, clock::Clock, entrypoint::ProgramResult,
    instruction::{get_stack_height, TRANSACTION_LEVEL_STACK_HEIGHT},
    program::{invoke, invoke_signed}, program_error::ProgramError,
    program_pack::Pack, pubkey::Pubkey, rent::Rent, system_instruction,
    system_program, sysvar::Sysvar,
};
use spl_token::{instruction as token, state::{Account, AccountState, Mint}};

#[cfg(not(feature = "no-entrypoint"))]
solana_program::entrypoint!(process_instruction);

const MATCH: &[u8] = b"bowlana:match:v2";
const YEAR: &[u8] = b"bowlana:burn:v1";
const TAG: [u8; 8] = *b"BOWLMA02";
const LEDGER: [u8; 8] = *b"BOWLYR01";
const ZERO: [u8; 32] = [0; 32];
const ATA: Pubkey = solana_program::pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const TOKEN22: Pubkey = solana_program::pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const RANKED_MINT: Pubkey = solana_program::pubkey!("6vzVRhxbXWH7zVn4CZNqdRam4ow32ThUqhLHLFs6pump");
const FEE_CAP: u64 = 5_000;
const ANNUAL_CAP: u64 = 20_000_000;
const COURTS: [(u8, u64); 20] = [
    (22,1000),(21,1500),(14,2000),(16,3000),(7,4000),(8,6000),(6,8000),
    (20,12000),(11,16000),(5,24000),(3,32000),(10,45000),(9,65000),
    (18,90000),(17,125000),(19,175000),(4,250000),(12,350000),(13,500000),(23,500000),
];
type R<T> = Result<T, ProgramError>;

/// No address fallback and no mutable admin initializer. A reviewed policy must
/// be compiled in before either new matches or annual journals can be opened.
fn approved_policy() -> Option<Policy> {
    None
}

fn ranked_asset(p: &Policy) -> bool {
    p.mint == RANKED_MINT && p.token_program == TOKEN22 && p.decimals == 6
}

fn funding_policy() -> R<Policy> {
    approved_policy().filter(ranked_asset).ok_or(ProgramError::InvalidArgument)
}

#[derive(BorshDeserialize, BorshSerialize, PartialEq, Eq, Clone, Copy, Debug)]
pub struct Policy {
    pub mint: Pubkey,
    pub token_program: Pubkey,
    pub decimals: u8,
    pub sponsor: Pubkey,
    pub referees: [Pubkey; 3],
    pub destinations: [Pubkey; 3], // wallets for operations, rewards and capped remainder
    pub max_lock_slots: u16,
    pub opening_year: u16,
    pub opening_burn: u64, // base units already allocated before enabling this deployment
}

#[derive(BorshDeserialize, BorshSerialize, Clone, Copy)]
pub struct Terms {
    pub policy: Policy,
    pub lane: u8,
    pub entry: u64, // exact base units, never lamports
    pub accept_by: u64,
    pub refund_at: u64,
}

#[derive(BorshDeserialize, BorshSerialize, Clone, Copy, PartialEq, Eq)]
pub enum Outcome { First, Second, Void }

#[derive(BorshDeserialize, BorshSerialize, Clone, Copy, PartialEq, Eq)]
pub enum Status { Funded, FirstWon, SecondWon, Voided, TimedOut }

#[derive(BorshDeserialize, BorshSerialize)]
pub enum Action {
    OpenYear,
    Fund { match_id: [u8; 32], terms: Terms, epoch: u64 },
    Resolve { outcome: Outcome, evidence: [u8; 32] },
    Timeout,
    Claim { index: u8 },
    CloseVault,
    InitGate,
    Pause { epoch: u64 },
    Resume { epoch: u64 },
}

#[derive(BorshDeserialize, BorshSerialize)]
pub struct Receipt {
    magic: [u8; 8],
    pub match_id: [u8; 32],
    pub players: [Pubkey; 2],
    pub terms: Terms,
    pub status: Status,
    pub evidence: [u8; 32],
    pub finalized_at: u64,
    pub credits: [u64; 5], // immutable entitlement, not account balances
    pub burned: u64,
    pub claimed: u8, // bit per recipient
}
const RECEIPT_SIZE: usize = 8 + 32 + 64 + (9 * 32 + 1 + 2 + 2 + 8 + 1 + 24) + 1 + 32 + 8 + 40 + 8 + 1;

#[derive(BorshDeserialize, BorshSerialize)]
struct Journal { magic: [u8; 8], mint: Pubkey, year: u16, burned: u64 }
const JOURNAL_SIZE: usize = 8 + 32 + 2 + 8;

fn valid(condition: bool) -> ProgramResult {
    if condition { Ok(()) } else { Err(ProgramError::InvalidArgument) }
}
fn add(a: u64, b: u64) -> R<u64> { a.checked_add(b).ok_or(ProgramError::ArithmeticOverflow) }
fn mul(a: u64, b: u64) -> R<u64> { a.checked_mul(b).ok_or(ProgramError::ArithmeticOverflow) }
fn scale(p: &Policy) -> R<u64> {
    valid(p.decimals <= 9)?;
    Ok(10u64.pow(u32::from(p.decimals)))
}
fn utc_year(timestamp: i64) -> R<u16> {
    valid(timestamp >= 0)?;
    let mut days = timestamp / 86_400;
    for year in 1970u16..=2200 {
        let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
        let length = if leap { 366 } else { 365 };
        if days < length { return Ok(year); }
        days -= length;
    }
    Err(ProgramError::InvalidArgument)
}
fn court_entry(lane: u8, unit: u64) -> R<u64> {
    let (_, whole) = COURTS.iter().find(|(id, _)| *id == lane).ok_or(ProgramError::InvalidArgument)?;
    mul(*whole, unit)
}
fn validate_terms(t: &Terms, id: [u8; 32], players: [Pubkey; 2], slot: u64, vault: Pubkey) -> ProgramResult {
    let p = &t.policy;
    valid(supported(&p.token_program) && (3..=9).contains(&p.decimals))?;
    valid(id != ZERO && slot <= t.accept_by && t.accept_by < t.refund_at
        && t.refund_at - slot <= u64::from(p.max_lock_slots))?;
    let ids = [
        players[0], players[1], p.sponsor, p.referees[0], p.referees[1], p.referees[2],
        p.destinations[0], p.destinations[1], p.destinations[2], p.mint,
    ];
    for (i, key) in ids.iter().enumerate() {
        valid(*key != system_program::id() && *key != vault && !ids[..i].contains(key))?;
        if i < 6 {
            use solana_curve25519::edwards::{validate_edwards, PodEdwardsPoint};
            valid(validate_edwards(&PodEdwardsPoint(key.to_bytes())))?;
        }
    }
    let unit = scale(p)?;
    valid(t.entry == court_entry(t.lane, unit)?)?;
    // Require exact representability of every split before accepting deposits.
    distribution(t, true, 0)?;
    Ok(())
}

fn distribution(t: &Terms, first: bool, prior: u64) -> R<([u64; 5], u64)> {
    let unit = scale(&t.policy)?;
    let pot = mul(t.entry, 2)?;
    let cap = mul(ANNUAL_CAP, unit)?;
    valid(prior <= cap && pot % 50 == 0)?;
    let fee = (pot / 50).min(mul(FEE_CAP, unit)?);
    valid(fee % 8 == 0)?;
    let eighth = fee / 8;
    let burn = eighth.min(cap - prior);
    let payout = pot - fee;
    let credits = [
        if first { payout } else { 0 }, if first { 0 } else { payout },
        mul(eighth, 5)?, mul(eighth, 2)?, eighth - burn,
    ];
    valid(credits.iter().copied().try_fold(burn, add)? == pot)?;
    Ok((credits, burn))
}

impl Receipt {
    fn open(&self) -> ProgramResult { valid(self.status == Status::Funded) }

    fn decide(&mut self, slot: u64, signers: [Pubkey; 2], outcome: Outcome,
              evidence: [u8; 32], prior: u64) -> ProgramResult {
        self.open()?;
        valid(slot < self.terms.refund_at && evidence != ZERO && signers[0] != signers[1]
            && signers.iter().all(|r| self.terms.policy.referees.contains(r)))?;
        if outcome == Outcome::Void {
            self.refund(slot, Status::Voided);
        } else {
            let first = outcome == Outcome::First;
            let (credits, burn) = distribution(&self.terms, first, prior)?;
            self.status = if first { Status::FirstWon } else { Status::SecondWon };
            self.credits = credits;
            self.burned = burn;
            self.finalized_at = slot;
        }
        self.evidence = evidence;
        Ok(())
    }

    fn refund(&mut self, slot: u64, status: Status) {
        self.credits = [self.terms.entry, self.terms.entry, 0, 0, 0];
        self.status = status;
        self.finalized_at = slot;
    }

    fn timeout(&mut self, slot: u64) -> ProgramResult {
        self.open()?;
        valid(slot >= self.terms.refund_at)?;
        self.refund(slot, Status::TimedOut);
        Ok(())
    }

    fn pending(&self, index: usize) -> bool {
        index < 5 && self.credits[index] != 0 && self.claimed & (1u8 << index) == 0
    }

    fn owner(&self, i: usize) -> Pubkey {
        if i < 2 { self.players[i] } else { self.terms.policy.destinations[i-2] }
    }
}

fn signer(a: &AccountInfo) -> ProgramResult {
    if !a.is_signer { return Err(ProgramError::MissingRequiredSignature); }
    Ok(())
}
fn writable(a: &AccountInfo) -> ProgramResult { valid(a.is_writable && !a.executable) }
fn derive(program: &Pubkey, seeds: &[&[u8]]) -> R<(Pubkey, u8)> {
    Pubkey::try_find_program_address(seeds, program).ok_or(ProgramError::InvalidSeeds)
}

fn read<T: BorshDeserialize>(program: &Pubkey, a: &AccountInfo, len: usize) -> R<T> {
    writable(a)?;
    valid(a.owner == program && a.data_len() == len)?;
    borsh::from_slice(&a.try_borrow_data()?).map_err(|_| ProgramError::InvalidAccountData)
}
fn write<T: BorshSerialize>(a: &AccountInfo, data: &T) -> ProgramResult {
    let bytes = borsh::to_vec(data).map_err(|_| ProgramError::InvalidAccountData)?;
    valid(bytes.len() == a.data_len())?;
    a.try_borrow_mut_data()?.copy_from_slice(&bytes);
    Ok(())
}
fn receipt(program: &Pubkey, a: &AccountInfo) -> R<(Receipt, u8)> {
    let r: Receipt = read(program, a, RECEIPT_SIZE)?;
    let (key, bump) = derive(program, &[MATCH, &r.match_id])?;
    valid(r.magic == TAG && *a.key == key)?;
    Ok((r, bump))
}

// Only the sponsor funds rent for new PDA state. No SOL entry or payout.
fn allocate<'a>(
    program: &Pubkey, a: &AccountInfo<'a>, sponsor: &AccountInfo<'a>, system: &AccountInfo<'a>,
    seeds_with_bump: &[&[u8]], size: usize,
) -> ProgramResult {
    signer(sponsor)?;
    writable(sponsor)?;
    writable(a)?;
    valid(*system.key == system_program::id() && system.executable)?;
    valid(a.owner == system.key && a.data_is_empty())?;
    valid(sponsor.owner == system.key && sponsor.data_is_empty())?;
    let top_up = Rent::get()?.minimum_balance(size).saturating_sub(a.lamports());
    if top_up > 0 {
        invoke(&system_instruction::transfer(sponsor.key, a.key, top_up),
               &[sponsor.clone(), a.clone(), system.clone()])?;
    }
    let infos = [a.clone(), system.clone()];
    invoke_signed(&system_instruction::allocate(a.key, size as u64), &infos, &[seeds_with_bump])?;
    invoke_signed(&system_instruction::assign(a.key, program), &infos, &[seeds_with_bump])?;
    valid(a.owner == program)
}

fn supported(id: &Pubkey) -> bool { *id == spl_token::id() || *id == TOKEN22 }

// Metadata has no authority over transfers. Do not depend on a mutable name,
// URL or pointer destination during recovery. Check identity at onboarding.
fn check_layout(data: &[u8], program: &Pubkey, mint: bool) -> ProgramResult {
    valid(supported(program))?;
    let base = if mint { Mint::LEN } else { Account::LEN };
    if data.len() == base { return Ok(()); }
    valid(*program == TOKEN22 && data.len() > 166 && data.len() != 355)?;
    valid(data[base..165].iter().all(|b| *b == 0) && data[165] == if mint {1} else {2})?;
    let mut tlv = &data[166..];
    let mut flags = 0u8;
    while !tlv.is_empty() {
        valid(tlv.len() >= 4)?;
        let kind = u16::from_le_bytes([tlv[0],tlv[1]]);
        let size = usize::from(u16::from_le_bytes([tlv[2],tlv[3]]));
        let flag = match (mint,kind,size) {
            (true,18,64) => 1,       // MetadataPointer
            (true,19,80..) => 2,    // TokenMetadata
            (false,7,0) => 4,       // ImmutableOwner
            _ => return Err(ProgramError::InvalidAccountData),
        };
        valid(flags & flag == 0 && tlv.len() >= 4 + size)?;
        flags |= flag;
        tlv = &tlv[4 + size..];
    }
    valid(flags == if mint {3} else {4})
}

fn check_mint(p: &Policy, mint: &AccountInfo, spl: &AccountInfo) -> ProgramResult {
    valid(*spl.key == p.token_program && spl.executable && mint.owner == spl.key
        && *mint.key == p.mint && p.mint != spl_token::native_mint::id())?;
    let bytes = mint.try_borrow_data()?;
    check_layout(&bytes, spl.key, true)?;
    let m = Mint::unpack(&bytes[..Mint::LEN])?;
    valid(m.decimals == p.decimals && m.freeze_authority.is_none() && m.mint_authority.is_none())
}
fn balance(account: &AccountInfo, p: &Policy, owner: &Pubkey, vault: bool) -> R<u64> {
    writable(account)?;
    valid(account.owner == &p.token_program)?;
    let ata = derive(&ATA, &[owner.as_ref(), p.token_program.as_ref(), p.mint.as_ref()])?.0;
    valid(*account.key == ata)?;
    let bytes = account.try_borrow_data()?;
    check_layout(&bytes, &p.token_program, false)?;
    let t = Account::unpack(&bytes[..Account::LEN])?;
    valid(t.owner == *owner && t.mint == p.mint && t.state == AccountState::Initialized
        && t.is_native.is_none())?;
    if vault { valid(t.delegate.is_none() && t.delegated_amount == 0 && t.close_authority.is_none())?; }
    Ok(t.amount)
}

// The checked transfer, burn and close instructions have identical wire
// formats. The legacy builders themselves accept only the legacy program ID.
fn route(mut ix: solana_program::instruction::Instruction, id: &Pubkey)
    -> R<solana_program::instruction::Instruction> {
    valid(supported(id) && ix.program_id == spl_token::id())?;
    ix.program_id = *id;
    Ok(ix)
}

fn transfer<'a>(
    from: &AccountInfo<'a>, to: &AccountInfo<'a>, authority: &AccountInfo<'a>,
    mint: &AccountInfo<'a>, spl: &AccountInfo<'a>, value: u64, decimals: u8,
    signers: &[&[&[u8]]],
) -> ProgramResult {
    valid(from.key != to.key)?;
    let ix = route(token::transfer_checked(&spl_token::id(), from.key, mint.key, to.key, authority.key, &[], value, decimals)?, spl.key)?;
    invoke_signed(&ix, &[from.clone(), mint.clone(), to.clone(), authority.clone(), spl.clone()], signers)
}

const GATE: &[u8] = b"bowlana:gate:v1";
const GATE_SIZE: usize = 17;
#[derive(BorshDeserialize, BorshSerialize)]
struct Gate { magic: [u8; 8], epoch: u64, paused: bool }
impl Gate {
    fn new() -> Self { Self { magic: *b"BOWLGATE", epoch: 0, paused: true } }
    fn check(&self, epoch: u64, paused: bool) -> ProgramResult {
        valid(self.magic == *b"BOWLGATE" && self.epoch == epoch && self.paused == paused)
    }
    fn change(&mut self, p: &Policy, epoch: u64, pause: bool, authorities: &[Pubkey]) -> ProgramResult {
        self.check(epoch, !pause)?;
        if pause {
            valid(authorities.len() == 1 && (authorities[0] == p.sponsor || p.referees.contains(&authorities[0])))?;
        } else {
            valid(authorities.len() == 2 && authorities[0] != authorities[1]
                && authorities.iter().all(|key| p.referees.contains(key)))?;
        }
        self.epoch = add(self.epoch, 1)?;
        self.paused = pause;
        Ok(())
    }
}
fn load_gate(program: &Pubkey, gate: &AccountInfo, policy: &Policy) -> R<Gate> {
    valid(*gate.key == derive(program, &[GATE, policy.mint.as_ref()])?.0
        && gate.owner == program && !gate.executable && gate.data_len() == GATE_SIZE)?;
    borsh::from_slice(&gate.try_borrow_data()?).map_err(|_| ProgramError::InvalidAccountData)
}

// Isolate funding from settlement to stay within Solana's SBF frame limit.
#[inline(never)]
fn fund_match(program: &Pubkey, accounts: &[AccountInfo], clock: &Clock,
              (match_id, terms, epoch): ([u8; 32], Terms, u64)) -> ProgramResult {
    let [state, vault, mint, a, source_a, b, source_b, sponsor, system, spl, journal, gate] = accounts
        else { return Err(ProgramError::InvalidArgument); };
    let p = &terms.policy;
    valid(funding_policy()? == *p && p.sponsor == *sponsor.key)?;
    load_gate(program, gate, p)?.check(epoch,false)?;
    signer(a)?;
    signer(b)?;
    let (key, bump) = derive(program, &[MATCH, &match_id])?;
    valid(key == *state.key)?;
    let players = [*a.key, *b.key];
    validate_terms(&terms, match_id, players, clock.slot, *vault.key)?;
    check_mint(p, mint, spl)?;
    // No match may start without the current calendar year's journal.
    let year = utc_year(clock.unix_timestamp)?;
    journal_for(program, journal, p, year)?;
    let old = balance(vault, p, state.key, true)?;
    valid(balance(source_a, p, a.key, false)? >= terms.entry)?;
    valid(balance(source_b, p, b.key, false)? >= terms.entry)?;
    allocate(program, state, sponsor, system, &[MATCH, &match_id, &[bump]], RECEIPT_SIZE)?;
    transfer(source_a, vault, a, mint, spl, terms.entry, p.decimals, &[])?;
    transfer(source_b, vault, b, mint, spl, terms.entry, p.decimals, &[])?;
    valid(balance(vault, p, state.key, true)? == add(old, mul(terms.entry, 2)?)?)?;
    write(state, &Receipt {
        magic: TAG, match_id, players, terms, status: Status::Funded,
        evidence: ZERO, finalized_at: 0, credits: [0; 5], burned: 0, claimed: 0,
    })
}

pub fn process_instruction(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    valid(get_stack_height() == TRANSACTION_LEVEL_STACK_HEIGHT)?;
    let action: Action = borsh::from_slice(data).map_err(|_| ProgramError::InvalidInstructionData)?;
    let clock = Clock::get()?;
    match action {
        Action::OpenYear => {
            let [journal, sponsor, system] = accounts else { return Err(ProgramError::InvalidArgument); };
            let p = funding_policy()?;
            let year = utc_year(clock.unix_timestamp)?;
            let raw = year.to_le_bytes();
            let (key, bump) = derive(program, &[YEAR, p.mint.as_ref(), &raw])?;
            valid(*sponsor.key == p.sponsor && *journal.key == key && year >= p.opening_year)?;
            let burned = if year == p.opening_year { p.opening_burn } else { 0 };
            valid(burned <= mul(ANNUAL_CAP, scale(&p)?)?)?;
            allocate(program, journal, sponsor, system,
                &[YEAR, p.mint.as_ref(), &raw, &[bump]], JOURNAL_SIZE)?;
            write(journal, &Journal { magic: LEDGER, mint: p.mint, year, burned })
        }
        Action::InitGate => {
            let [gate,sponsor,system] = accounts else { return Err(ProgramError::InvalidArgument); };
            let p = funding_policy()?;
            let (key,bump) = derive(program, &[GATE,p.mint.as_ref()])?;
            valid(*sponsor.key == p.sponsor && *gate.key == key)?;
            allocate(program,gate,sponsor,system,&[GATE,p.mint.as_ref(),&[bump]],GATE_SIZE)?;
            write(gate,&Gate::new())
        }
        Action::Pause { epoch } | Action::Resume { epoch } => {
            let pause = matches!(action, Action::Pause { .. });
            let p = funding_policy()?;
            let [gate,auth @ ..] = accounts else { return Err(ProgramError::InvalidArgument); };
            writable(gate)?;
            valid(auth.len() == if pause {1} else {2})?;
            let mut current = load_gate(program,gate,&p)?;
            for a in auth { signer(a)?; }
            let keys: Vec<Pubkey> = auth.iter().map(|a| *a.key).collect();
            current.change(&p,epoch,pause,&keys)?;
            write(gate,&current)
        }
        Action::Fund { match_id, terms, epoch } =>
            fund_match(program, accounts, &clock, (match_id, terms, epoch)),
        Action::Resolve { outcome, evidence } => {
            let [state, vault, mint, journal, r1, r2, spl] = accounts
                else { return Err(ProgramError::InvalidArgument); };
            let (mut r, bump) = receipt(program, state)?;
            signer(r1)?;
            signer(r2)?;
            let p = r.terms.policy;
            check_mint(&p, mint, spl)?;
            writable(mint)?;
            let before = balance(vault, &p, state.key, true)?;
            valid(before >= mul(r.terms.entry, 2)?)?;
            let year = utc_year(clock.unix_timestamp)?;
            let mut j = journal_for(program, journal, &p, year)?;
            r.decide(clock.slot, [*r1.key, *r2.key], outcome, evidence, j.burned)?;
            if r.burned > 0 {
                writable(journal)?;
                let ix = route(token::burn_checked(&spl_token::id(), vault.key, mint.key, state.key,
                    &[], r.burned, p.decimals)?, spl.key)?;
                invoke_signed(&ix, &[vault.clone(), mint.clone(), state.clone(), spl.clone()],
                    &[&[MATCH, &r.match_id, &[bump]]])?;
                valid(add(balance(vault, &p, state.key, true)?, r.burned)? == before)?;
                j.burned = add(j.burned, r.burned)?;
                write(journal, &j)?;
            }
            write(state, &r)
        }
        Action::Timeout => {
            let [state] = accounts else { return Err(ProgramError::InvalidArgument); };
            let (mut r, _) = receipt(program, state)?;
            r.timeout(clock.slot)?;
            write(state, &r)
        }
        Action::Claim { index } => {
            let [state, vault, mint, target, spl] = accounts else { return Err(ProgramError::InvalidArgument); };
            let (mut r, bump) = receipt(program, state)?;
            let i = usize::from(index);
            valid(r.status != Status::Funded && r.pending(i))?;
            let p = r.terms.policy;
            check_mint(&p, mint, spl)?;
            balance(vault, &p, state.key, true)?;
            balance(target, &p, &r.owner(i), false)?;
            transfer(vault, target, state, mint, spl, r.credits[i], p.decimals,
                     &[&[MATCH, &r.match_id, &[bump]]])?;
            r.claimed |= 1u8 << i;
            write(state, &r)
        }
        Action::CloseVault => {
            let [state, vault, mint, target, sponsor, spl] = accounts else { return Err(ProgramError::InvalidArgument); };
            let (r, bump) = receipt(program, state)?;
            let p = r.terms.policy;
            valid(r.status != Status::Funded && (0..5).all(|i| !r.pending(i)))?;
            valid(*sponsor.key == p.sponsor)?;
            writable(sponsor)?;
            check_mint(&p, mint, spl)?;
            let dust = balance(vault, &p, state.key, true)?;
            let seeds: &[&[u8]] = &[MATCH, &r.match_id, &[bump]];
            if dust > 0 {
                balance(target, &p, &p.destinations[2], false)?;
                transfer(vault, target, state, mint, spl, dust, p.decimals, &[seeds])?;
            }
            let close = route(token::close_account(&spl_token::id(), vault.key, sponsor.key, state.key, &[])?, spl.key)?;
            invoke_signed(&close, &[vault.clone(), sponsor.clone(), state.clone(), spl.clone()], &[seeds])
        }
    }
}

fn journal_for(program: &Pubkey, a: &AccountInfo, p: &Policy, year: u16) -> R<Journal> {
    let (key, _) = derive(program, &[YEAR, p.mint.as_ref(), &year.to_le_bytes()])?;
    valid(*a.key == key && a.owner == program && a.data_len() == JOURNAL_SIZE)?;
    let j: Journal = borsh::from_slice(&a.try_borrow_data()?).map_err(|_| ProgramError::InvalidAccountData)?;
    valid(j.magic == LEDGER && j.year == year && j.mint == p.mint && j.burned <= mul(ANNUAL_CAP, scale(p)?)?)?;
    Ok(j)
}

#[cfg(test)]
mod tests;
