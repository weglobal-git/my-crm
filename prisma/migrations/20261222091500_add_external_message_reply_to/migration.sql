-- WhatsApp Quoted Reply display: persist referenced external message ID (wamid)
-- from ChakraHQ history sync (inReplyTo), real-time Meta webhooks (context.id),
-- and CRM-initiated quoted replies.
ALTER TABLE "ExternalMessage" ADD COLUMN IF NOT EXISTS "replyToExternalMessageId" TEXT;
