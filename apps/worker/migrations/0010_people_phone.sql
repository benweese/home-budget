-- A person's own phone number, set by them on the Account page: normalised digits with an optional leading +. Nullable.
-- No CHECK on purpose: the one writer runs core's `accountPhoneCheck`. The whole number never leaves the Worker (only its last four digits do).
ALTER TABLE `people` ADD `phone` text;
