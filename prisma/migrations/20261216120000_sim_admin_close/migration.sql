-- Admin -> Trading accounts: positions an administrator closes at the market price
-- are recorded with their own reason, so customers never see them as their own close.
ALTER TYPE "CloseReason" ADD VALUE IF NOT EXISTS 'ADMIN';
