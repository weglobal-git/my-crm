-- Additive idempotent enum extension for ChannelPlatform (EMAIL + PHONE_OFFLINE)
ALTER TYPE "ChannelPlatform" ADD VALUE IF NOT EXISTS 'EMAIL';
ALTER TYPE "ChannelPlatform" ADD VALUE IF NOT EXISTS 'PHONE_OFFLINE';
