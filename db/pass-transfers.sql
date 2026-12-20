CREATE TABLE `pass_transfers` (
	`reference` text PRIMARY KEY NOT NULL,
	`slot` text,
	`sku` text NOT NULL,
	`chain` text NOT NULL,
	`payer` text NOT NULL,
	`recipient` text NOT NULL,
	`amount` integer NOT NULL,
	`blockhash` text NOT NULL,
	`lastHeight` integer NOT NULL,
	`created` integer NOT NULL,
	`expires` integer NOT NULL,
	`state` text NOT NULL,
	`signature` text,
	`checked` integer DEFAULT 0 NOT NULL,
	`fee` integer,
	`confirmed` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pass_transfers_slot_unique` ON `pass_transfers` (`slot`);--> statement-breakpoint
CREATE UNIQUE INDEX `pass_transfers_signature_unique` ON `pass_transfers` (`signature`);