-- A person's own order of the dashboard's cards: a JSON list of card ids. Empty = the app's own order. No CHECK on purpose:
-- it is read through core's `cleanDashboardOrder`, so the list of cards changes in code alone.
ALTER TABLE `people` ADD `dashboard_order` text;