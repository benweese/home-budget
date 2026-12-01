-- A person may pick one of the app's built-in avatars: a short key, never an image. Empty = show initials.
-- No CHECK on purpose: a key the app does not know is read as empty, so the list changes in code alone.
ALTER TABLE `people` ADD `avatar` text;
