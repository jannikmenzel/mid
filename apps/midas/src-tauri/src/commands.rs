use crate::accounts::{Account, AccountInput};
use crate::allocation::{Allocation, Category as AssetCategory, Classification, Share};
use crate::assets::{
    Portfolio, Price, Security, SecurityInput, Trade, TradeInput, Valuation, ValuationInput,
};
use crate::categories::{Category, CategoryInput};
use crate::contracts::{Contract, ContractInput, ContractOverview};
use crate::db::AppState;
use crate::depot_import::{TradeDraft, TradeMapping};
use crate::detect::Suggestion;
use crate::dividends::DividendCalendar;
use crate::error::{AppError, AppResult};
use crate::goals::{SavingsGoalInput, SavingsGoals};
use crate::import::{CsvMapping, ImportDraft, ImportLogPage, ImportPreview, ImportResult};
use crate::networth::{NetWorth, Performance, Point};
use crate::quotes::{QuoteRefresh, Yahoo};
use crate::reserve::Reserve;
use crate::review::{ReviewCard, ReviewDecision};
use crate::risk::RiskMetrics;
use crate::rules::{Rule, RuleInput};
use crate::settings::{McpAccess, Settings};
use crate::transactions::{
    BulkEdit, CategoryFlow, CategorySpend, CounterpartyFlow, Deleted, MonthFlow, Transaction,
    TransactionFilter, TransactionInput, TransactionPage,
};

mid_core::commands! {
    read settings::get_settings() -> Settings, "Returns the app settings: language and whether the Yahoo Finance price service is on.";
    app settings::save_settings(settings: Settings) -> Settings, "Saves the app settings.";
    app settings::get_mcp_access() -> McpAccess, "Returns the MCP access settings.";
    app settings::save_mcp_access(access: McpAccess) -> McpAccess, "Saves the MCP access settings.";

    read accounts::list_accounts() -> Vec<Account>, "Lists all accounts with kind, institution, IBAN, currency and current balance. Archived accounts have archived = true.";
    write accounts::save_account(input: AccountInput) -> String, "Creates an account (without id) or updates it (with id) and returns its id. kind is checking, savings, credit_card, cash, depot, crypto, loan, property, vehicle or other. color is a hex color such as #4f7a8a. Accounts with in_net_worth false are never linked as transfers, so payments to them count as expenses; turning it off unlinks their existing transfers, except those created with transfer_account_id; turning it on again links matching transfers anew. business marks a business account whose bookings Midnight takes over: outgoing ones as business expenses, incoming ones to settle invoices.";
    delete accounts::delete_account(id: String) -> (), "Deletes an account together with its transactions, orders, value entries and the rules limited to it.";

    read categories::list_categories() -> Vec<Category>, "Lists all categories with parent, kind (expense, income or transfer), color and number of transactions.";
    write categories::save_category(input: CategoryInput) -> String, "Creates a category (without id) or updates it (with id) and returns its id. kind is expense, income or transfer. parent_id is a main category of the same kind, or null for a main category.";
    delete categories::delete_category(id: String) -> (), "Deletes a category. Its transactions become uncategorized. A category with subcategories cannot be deleted.";

    read transactions::list_transactions(filter: TransactionFilter) -> TransactionPage, "Lists transactions, newest first, with income and expense totals for the whole filter. Every filter field is optional. search matches counterparty, purpose, note and IBAN. from and to are dates. kinds is a subset of in, out and transfer. business true lists only bookings that count as business_expense or business_income, false all others. without_fixed_costs leaves out expenses linked to a contract and their refunds. limit defaults to 100, at most 1000; use offset to page.";
    read transactions::get_transaction(id: String) -> Transaction, "Returns one transaction.";
    write transactions::save_transaction(input: TransactionInput) -> Transaction, "Creates a transaction (without id) or updates it (with id). amount_cents is negative for money going out. status is booked or pending. transfer_account_id books it as a transfer to another own account: without a linked booking yet, Midas creates the opposite booking in that account. To link two existing bookings use link_transfers. Setting transfer_account_id to null deletes the opposite booking only if Midas created it, a real booking is only unlinked. A new name becomes a rule for that recipient. A new category updates the rule behind the booking, and other bookings of that rule follow, also those set by hand to the old category. only_this true changes this booking alone and leaves the rule as it is. preview_transaction tells how many would follow. Bank data of bookings imported from a bank or file (account, dates, amount, recipient, IBAN, purpose) cannot change.";
    read transactions::preview_transaction(input: TransactionInput) -> usize, "Counts how many other bookings would get the new category too if save_transaction were called with this input, because the booking's rule changes with it. Saves nothing. With only_this true the answer is 0.";
    write transactions::reset_transaction(id: String) -> (), "Clears manual category and contract locks on one transaction and reruns detection as if it had just been imported.";
    write transactions::reset_transactions(ids: Vec<String>) -> usize, "Clears manual category and contract locks on several transactions and reruns detection.";
    delete transactions::delete_transactions(ids: Vec<String>) -> Deleted, "Deletes transactions by id. A linked transfer booking that Midas created is deleted too, a real booking on the other side is only unlinked and gets its normal category back. Returns the deleted ids, the ids of opposite bookings deleted with them and the ids that were only unlinked.";
    write transactions::bulk_edit(edit: BulkEdit) -> usize, "Changes many transactions at once. set_category, set_contract and set_business choose which field to change, and a null id clears it. business marks bookings that are no transfer as business for Midnight: outgoing ones become business expenses, incoming ones settle invoices. Transfers are left alone. A new category updates the rules of the bookings and other bookings of those rules follow, unless only_this is true; preview_bulk_edit tells how many would follow. Returns the number of transactions in the request.";
    read transactions::preview_bulk_edit(edit: BulkEdit) -> usize, "Counts how many other bookings would get the new category too if bulk_edit were called with this edit, because the rules of the bookings change with it. Saves nothing. With only_this true the answer is 0.";
    read transactions::spending_by_category(from: String, to: String) -> Vec<CategorySpend>, "Expenses per category between two dates, both included.";
    read transactions::cashflow(from: String, to: String, without_fixed_costs: Option<bool>) -> Vec<MonthFlow>, "Income and expenses per month between two dates. Transfers between own accounts are left out. without_fixed_costs true leaves out expenses linked to a contract and their refunds.";
    read transactions::category_flow(from: String, to: String, without_fixed_costs: Option<bool>) -> Vec<CategoryFlow>, "Income and expenses per main category and month between two dates. Bookings in a subcategory get their own row with sub_id and sub_name, the main category in id. without_fixed_costs true leaves out expenses linked to a contract and their refunds.";
    read transactions::top_counterparties(from: String, to: String, without_fixed_costs: Option<bool>) -> Vec<CounterpartyFlow>, "Income and expenses per counterparty between two dates, with the number of transactions. without_fixed_costs true leaves out expenses linked to a contract and their refunds.";
    read transactions::counterparties() -> Vec<String>, "Lists up to 300 counterparty names, most frequent first.";

    read rules::list_rules() -> Vec<Rule>, "Lists the rules that categorize new and imported transactions.";
    write rules::save_rule(input: RuleInput) -> String, "Creates a rule (without id) or updates it (with id) and returns its id. A rule matches by counterparty or clean name, purpose, IBAN, account, direction (in, out or any) and amount range in cents, then sets a name (set_name) or a category (set_category_id). Rules with a purpose, IBAN, account or amount condition come before rules that only match a name.";
    delete rules::delete_rule(id: String) -> (), "Deletes a rule.";
    write rules::apply_rules() -> usize, "Runs all active rules on existing transactions and returns how many changed. Categories the user set by hand are kept.";
    read rules::preview_rule(input: RuleInput) -> i64, "Counts the existing transactions a rule would match, without saving it.";
    read review::review_queue() -> Vec<ReviewCard>, "Lists bookings Midas is unsure about, grouped by merchant and direction, with the suggested category, up to three suggestions and a few samples. Heaviest groups first.";
    read review::review_count() -> usize, "Counts the review cards, the groups of bookings Midas is unsure about.";
    write review::review_decide(decision: ReviewDecision) -> usize, "Decides one review card: name is the card's pattern, direction and purpose come from the card, new_name renames the merchant, category_id sets its category, ids are the card's ids. Creates or updates a rule that also applies to future bookings, except for bookings without a name.";
    read transfers::transfer_candidates(id: String) -> Vec<Transaction>, "Lists existing bookings that could be the other side of a transfer: another account, the opposite sign, at most 3 days apart and not linked yet. The amount is the same, or the outgoing side is larger by a fee of at most 2 % of the incoming amount. Bookings that name the other account's IBAN come first, then exact amounts.";
    write transfers::link_transfers(first: String, second: String) -> (), "Links two existing bookings as a transfer between own accounts without creating a new booking. They must be in different accounts, have opposite signs and not be linked yet. The outgoing amount may be larger by a fee of at most 2 % of the incoming amount. Both get a transfer category.";
    write transfers::unlink_transfer(id: String) -> (), "Removes the transfer link of a booking and its other side without deleting either. Both get their normal category back.";
    write refunds::relink_refunds() -> usize, "Links refunds that are not linked yet to a matching payment, including bookings created outside an import. Returns the number of new links.";
    write refunds::link_refunds(first: String, second: String) -> (), "Links one income and one expense as a refund pair by id, replacing their previous refund links. Either id may come first.";
    write refunds::unlink_refund(id: String) -> (), "Removes the refund link of a booking and its paired booking.";
    #[stateless] app export::save_csv(path: String, content: String) -> usize, "Writes an exported CSV to a file the user picked.";

    app import::import_preview(bytes: Vec<u8>) -> ImportPreview, "Reads a bank or broker CSV and finds its bookings and orders.";
    app import::csv_import(account_id: String, file_name: Option<String>, bytes: Vec<u8>, mapping: CsvMapping) -> ImportResult, "Imports a bank statement CSV.";
    app import::csv_draft(account_id: String, bytes: Vec<u8>, mapping: CsvMapping) -> ImportDraft, "Previews a bank statement import.";
    app depot_import::trade_csv_import(account_id: String, bytes: Vec<u8>, mapping: TradeMapping) -> ImportResult, "Imports a broker CSV.";
    app depot_import::trade_csv_draft(account_id: String, bytes: Vec<u8>, mapping: TradeMapping) -> TradeDraft, "Previews a broker import.";
    app import::list_imports_page(limit: i64, offset: i64) -> ImportLogPage, "Lists a page of bank and broker imports with file name, account, counts and time, newest first.";
    app import::clear_import_log() -> (), "Clears the import log without deleting imported bookings.";
    app import::rollback_import(id: String) -> usize, "Deletes all bookings and orders from one import and returns how many were removed.";

    read contracts::list_contracts() -> Vec<Contract>, "Lists contracts such as subscriptions, fixed costs and regular income, with frequency, next due date and monthly amount. amount_cents is negative for costs.";
    write contracts::save_contract(input: ContractInput) -> String, "Creates a contract (without id) or updates it (with id) and returns its id. frequency is weekly, biweekly, monthly, monthly_last_day, quarterly, half_yearly, yearly or custom with interval_days. status is active, paused or cancelled. notice_unit is days, weeks or months. Transactions whose counterparty contains match_counterparty belong to the contract. business marks a business contract: Midnight shows it as a recurring expense and takes over its bookings.";
    delete contracts::delete_contract(id: String) -> (), "Deletes a contract. Its payments stay and are no longer suggested as a contract until the hidden suggestions are cleared.";
    read contracts::contract_overview() -> ContractOverview, "Monthly costs and income of all active contracts, their number, and payments due in the next 30 days.";
    write contracts::link_contract_transactions(id: String) -> usize, "Links existing transactions that match the contract's match_counterparty to it and returns how many were linked.";
    write contracts::dismiss_price_change(id: String) -> (), "Hides the price change notice of a contract.";
    read detect::contract_suggestions() -> Vec<Suggestion>, "Finds recurring payments of the last two years that are no contract yet. Dismissed suggestions are left out.";
    write detect::dismiss_suggestion(key: String) -> (), "Hides a contract suggestion for good, by its key.";
    write detect::clear_dismissed_suggestions() -> (), "Shows hidden contract suggestions again by clearing the dismissed list.";

    read assets::list_securities() -> Vec<Security>, "Lists securities with ISIN, ticker symbol, kind (stock, etf, fund, bond, crypto, commodity or other) and latest price.";
    write assets::save_security(input: SecurityInput) -> String, "Creates a security (without id) or updates it (with id) and returns its id.";
    delete assets::delete_security(id: String) -> (), "Deletes a security.";
    read assets::list_trades(security_id: Option<String>) -> Vec<Trade>, "Lists orders, optionally for one security. kind is buy, sell, dividend or split.";
    write assets::save_trade(input: TradeInput) -> String, "Creates an order (without id) or updates it (with id) and returns its id. buy and sell need quantity and price_micros. dividend needs amount_cents. split needs quantity as new units per old unit. Selling more than is held is rejected.";
    delete assets::delete_trade(id: String) -> (), "Deletes an order.";
    read assets::list_prices(security_id: String) -> Vec<Price>, "Lists the stored prices of a security.";
    write assets::save_price(security_id: String, date: String, price_micros: i64) -> (), "Stores the price of a security on a date and replaces an existing one.";
    delete assets::delete_price(security_id: String, date: String) -> (), "Deletes the price of a security on a date.";
    read assets::portfolio() -> Portfolio, "The depot: open and closed positions with value, unrealized and realized gain, dividends and weight, and the split by kind.";
    read assets::list_valuations(account_id: String) -> Vec<Valuation>, "Lists the value entries of an account without transactions, such as a property, vehicle or loan.";
    write assets::save_valuation(input: ValuationInput) -> String, "Creates a value entry (without id) or updates it (with id) and returns its id.";
    delete assets::delete_valuation(id: String) -> (), "Deletes a value entry.";

    read networth::net_worth() -> NetWorth, "Current net worth with assets, liabilities, securities and the value of every account.";
    read networth::net_worth_history(range: String) -> Vec<Point>, "Net worth over time. range is 1m, 3m, 6m, ytd, 1y, 5y or max.";
    read networth::brokerage_performance(range: String) -> Performance, "Market return of the depot and crypto accounts with deposits and withdrawals taken out (time-weighted), next to the chosen benchmark. Percent values are plain numbers, 5.2 means 5.2 %. range is 1m, 3m, 6m, ytd, 1y, 5y or max.";
    read reserve::emergency_fund() -> Reserve, "The emergency fund: money on checking, savings and cash accounts (no depot cash) against a target based on the last 12 full months. The target covers 3 months of average expenses plus up to 2 months for swinging income and up to 1 month for the share of fixed costs. Months are plain numbers, 4.5 means four and a half months. target_cents is null with fewer than 3 months of data.";
    read goals::savings_goals() -> SavingsGoals, "Savings goals measured against the current net worth. monthly_change_cents is the average net worth change per month over the last 12 months, null with less than 3 months of history. Per goal: remaining_cents to the target, progress from 0 to 1, eta as the date it is reached at that pace (null without growth or once reached), needed_monthly_cents to reach target_date in time, and on_track whether the pace is enough for target_date.";
    write goals::save_savings_goal(input: SavingsGoalInput) -> String, "Creates a savings goal (without id) or updates it (with id) and returns its id. target_cents is the net worth to reach and must be above zero. target_date is optional.";
    delete goals::delete_savings_goal(id: String) -> (), "Deletes a savings goal.";
    write benchmarks::set_benchmark(key: Option<String>) -> (), "Sets the index the brokerage return is compared with: msci_world, msci_acwi, msci_acwi_imi, sp500 or inflation. null clears it.";
    #[stateless] read allocation::taxonomy(taxonomy: String) -> Vec<AssetCategory>, "Lists the categories of a classification with key, parent and depth. taxonomy is sectors (GICS: sector, industry group, industry, sub-industry), regions (region, subregion, country as country_XX) or risk (groups low, medium and high with risk classes 1 to 7). The keys match Wealthfolio's.";
    read allocation::list_classifications(security_id: Option<String>) -> Vec<Classification>, "Lists how securities are classified by sector, region and risk class, optionally for one security. weight_bp is the share in basis points, 10000 is 100 %. source is manual or wealthfolio.";
    write allocation::set_classification(security_id: String, taxonomy: String, shares: Vec<Share>) -> (), "Replaces the sectors, regions or risk class of one security. shares lists category keys from taxonomy with weight_bp in basis points, together at most 10000; the rest counts as not classified. Risk takes exactly one class from 1 to 7. An empty list clears it. A classification set here replaces the one from Wealthfolio and later syncs leave it alone; clearing it lets the next sync fill it again.";
    write allocation::set_targets(taxonomy: String, targets: Vec<Share>) -> (), "Replaces the target allocation of sectors, regions, risk or custom. targets lists keys with weight_bp, together exactly 10000; an empty list clears the targets. For sectors and regions the keys are categories on any level that must not contain each other, for risk the groups low, medium and high, for custom security ids. The key other takes everything without its own target, for custom every other position.";
    read allocation::allocation(taxonomy: String, contribution_cents: i64) -> Allocation, "The depot split by sectors, regions or risk, looking through the weights of each security, against the target allocation. Without targets the split is by top-level category. Percentages are of the classified value, unassigned_cents was not classified. Classified value outside every target lands in the bucket other, with target 0 unless other has a target of its own. With taxonomy custom the buckets are the securities picked with set_targets, percentages are of their value and unassigned_cents is the rest of the depot, left out unless other has a target. rebalance_cents is what to buy (positive) or sell (negative) per bucket to reach the targets; buy_cents spreads contribution_cents of new money without selling. contribution_cents is at most 100,000,000,000.";
    read dividends::dividend_calendar(months: i64) -> DividendCalendar, "Dividends received in the last 12 months and expected in the next months (1 to 24), per item and per month, gross before taxes. status is received or projected (repeats the rhythm of the last two years for the current holding, with the latest amount per share, for half-yearly and yearly payers with the amount of a year before). basis says whether a projection comes from own dividend orders or the price service. received_cents covers the last 12 months, expected_cents and yield_pct the next 12 months; yield_pct is null for fewer than 12 months.";
    read risk::risk_metrics(range: String) -> RiskMetrics, "Swings of the depot and crypto accounts: yearly volatility from weekly time-weighted returns, the largest fall from a high (max_drawdown with peak, trough and recovery date) and the current fall below the high. Percent values are plain numbers, -12.5 means -12.5 %. range is 1m, 3m, 6m, ytd, 1y, 5y or max. Volatility needs at least 4 weeks.";

    @extra {
        refresh_quotes,
        crate::benchmarks::refresh_benchmark,
        crate::fints::fints_available,
        crate::fints::fints_banks,
        crate::fints::bank_connections,
        crate::fints::save_bank_connection,
        crate::fints::delete_bank_connection,
        crate::fints::bank_sync,
        crate::fints::bank_sync_tan,
        crate::fints::bank_sync_poll,
        crate::fints::bank_sync_cancel,
        crate::wealthfolio::wealthfolio_info,
        crate::wealthfolio::save_wealthfolio,
        crate::wealthfolio::wealthfolio_accounts,
        crate::wealthfolio::link_wealthfolio,
        crate::wealthfolio::wealthfolio_sync,
        crate::paypal::paypal_info,
        crate::paypal::save_paypal,
        crate::paypal::delete_paypal,
        crate::paypal::paypal_sync
    }
}

#[tauri::command]
pub async fn refresh_quotes(app: tauri::AppHandle) -> AppResult<QuoteRefresh> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        crate::quotes::refresh_with(&app.state::<AppState>(), &Yahoo::new())
    })
    .await
    .map_err(|e| AppError::Msg(e.to_string()))?
}
