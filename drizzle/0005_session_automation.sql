CREATE TABLE `SessionAutomation` (
	`id` text PRIMARY KEY NOT NULL,
	`sessionId` text NOT NULL,
	`userId` text NOT NULL,
	`recordingId` text,
	`status` text NOT NULL,
	`stage` text NOT NULL,
	`request` JSONB NOT NULL,
	`transcriptionJobId` text,
	`summaryJobId` text,
	`suggestionJobId` text,
	`transcriptRevision` text,
	`summaryRevision` text,
	`originalTitle` text NOT NULL,
	`originalNotes` text,
	`errorMessage` text,
	`updatedAt` DATETIME NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `Session`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `SessionAutomation_sessionId_key` ON `SessionAutomation` (`sessionId`);