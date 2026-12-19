-- #redesign-status-styles: the status-page illustration style and animation concept.
--
-- Both are optional additions to the global theme preference. NULL keeps the previous
-- behavior: status pages show the active theme's pet (Sumi & the Theme Pets) with the
-- Peek & Blink animation. Values are validated tolerantly in code, so an unknown stored
-- value reads as unset rather than failing the row.
ALTER TABLE `theme_preferences` ADD `status_style` text;--> statement-breakpoint
ALTER TABLE `theme_preferences` ADD `status_animation` text;
