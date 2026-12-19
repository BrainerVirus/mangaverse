-- #redesign-settings: appearance (light/dark/system) and the theme-pet override.
--
-- Both are optional additions to the global theme preference. NULL keeps the previous
-- behavior: appearance follows the `dark` flag and the pet follows the active theme
-- (`auto`). Values are validated tolerantly in code, so an unknown stored value reads
-- as unset rather than failing the row.
ALTER TABLE `theme_preferences` ADD `appearance` text;--> statement-breakpoint
ALTER TABLE `theme_preferences` ADD `pet` text;
