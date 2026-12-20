CREATE TABLE `match_pots` (
	`id` text PRIMARY KEY NOT NULL,
	`a` text NOT NULL,
	`b` text NOT NULL,
	`lane` integer NOT NULL,
	`entry` integer NOT NULL,
	`funded` integer NOT NULL,
	`opened` integer NOT NULL,
	`at` integer NOT NULL,
	`status` text NOT NULL,
	`reason` text NOT NULL,
	`winner` integer,
	`payout` integer DEFAULT 0 NOT NULL,
	`fee` integer DEFAULT 0 NOT NULL,
	`burn8` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pots_home` ON `match_pots` (`a`,`at`);--> statement-breakpoint
CREATE INDEX `pots_away` ON `match_pots` (`b`,`at`);--> statement-breakpoint
CREATE INDEX `pots_year` ON `match_pots` (`status`,`at`);--> statement-breakpoint
