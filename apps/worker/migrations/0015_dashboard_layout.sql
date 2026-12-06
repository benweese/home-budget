-- A person's own layouts of the dashboard (MR-120): JSON `{ "wide": [...], "phone": [...] }`, one list of cards per screen. Empty = the app's own layouts. No CHECK on purpose:
-- it is read through core's `cleanDashboardLayout`, so the list of cards and their settings change in code alone. The older single order (`dashboard_order`, 0007) stays and seeds both layouts until someone customizes one.
ALTER TABLE `people` ADD `dashboard_layout` text;
