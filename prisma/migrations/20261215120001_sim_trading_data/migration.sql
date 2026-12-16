-- Simulated trading: the simulated-USD asset and the default instrument list.
-- Separate from the structure migration because Postgres can't use an enum value
-- in the same transaction that added it. Safe to re-run (ON CONFLICT DO NOTHING);
-- admins edit everything afterwards in Admin -> Trading -> Instruments.
-- Launches crypto only: the Twelve Data instruments (forex, metals, stocks, indices)
-- start hidden; show them in Admin -> Trading -> Instruments once TWELVEDATA_API_KEY is set.

-- Simulated USD. enabled=false keeps it out of every real coin list, price feed and wallet.
INSERT INTO "assets" ("code", "name", "type", "decimals", "enabled", "trading_enabled", "sort_order")
VALUES ('VUSD', 'Simulated USD', 'VIRTUAL', 2, false, false, 999)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "instruments"
  ("symbol", "name", "category", "provider", "provider_symbol", "quote_currency", "digits", "contract_size",
   "min_lots", "max_lots", "lot_step", "spread_points", "commission_per_lot", "leverage", "max_quote_age_sec", "sort_order", "enabled", "updated_at")
VALUES
  -- Forex: 1 lot = 100,000 units of the base currency.
  ('EURUSD', 'Euro / US Dollar',              'FOREX', 'TWELVE_DATA', 'EUR/USD', 'USD', 5, 100000, 0.01, 50, 0.01, 12, 7, 100, 60, 10, false, now()),
  ('GBPUSD', 'British Pound / US Dollar',     'FOREX', 'TWELVE_DATA', 'GBP/USD', 'USD', 5, 100000, 0.01, 50, 0.01, 15, 7, 100, 60, 11, false, now()),
  ('USDJPY', 'US Dollar / Japanese Yen',      'FOREX', 'TWELVE_DATA', 'USD/JPY', 'JPY', 3, 100000, 0.01, 50, 0.01, 14, 7, 100, 60, 12, false, now()),
  ('USDCHF', 'US Dollar / Swiss Franc',       'FOREX', 'TWELVE_DATA', 'USD/CHF', 'CHF', 5, 100000, 0.01, 50, 0.01, 16, 7, 100, 60, 13, false, now()),
  ('AUDUSD', 'Australian Dollar / US Dollar', 'FOREX', 'TWELVE_DATA', 'AUD/USD', 'USD', 5, 100000, 0.01, 50, 0.01, 14, 7, 100, 60, 14, false, now()),
  ('USDCAD', 'US Dollar / Canadian Dollar',   'FOREX', 'TWELVE_DATA', 'USD/CAD', 'CAD', 5, 100000, 0.01, 50, 0.01, 18, 7, 100, 60, 15, false, now()),
  ('NZDUSD', 'New Zealand Dollar / US Dollar','FOREX', 'TWELVE_DATA', 'NZD/USD', 'USD', 5, 100000, 0.01, 50, 0.01, 18, 7, 100, 60, 16, false, now()),
  ('EURGBP', 'Euro / British Pound',          'FOREX', 'TWELVE_DATA', 'EUR/GBP', 'GBP', 5, 100000, 0.01, 50, 0.01, 16, 7, 100, 60, 17, false, now()),
  ('EURJPY', 'Euro / Japanese Yen',           'FOREX', 'TWELVE_DATA', 'EUR/JPY', 'JPY', 3, 100000, 0.01, 50, 0.01, 20, 7, 100, 60, 18, false, now()),
  -- Metals: gold 1 lot = 100 oz, silver 1 lot = 5,000 oz.
  ('XAUUSD', 'Gold / US Dollar',              'METAL', 'TWELVE_DATA', 'XAU/USD', 'USD', 2, 100,    0.01, 20, 0.01, 30, 0, 50, 60, 20, false, now()),
  ('XAGUSD', 'Silver / US Dollar',            'METAL', 'TWELVE_DATA', 'XAG/USD', 'USD', 3, 5000,   0.01, 20, 0.01, 30, 0, 50, 60, 21, false, now()),
  -- Crypto (Binance, priced in USDT; USDT is valued 1:1 with simulated USD).
  ('BTCUSD', 'Bitcoin',                       'CRYPTO','BINANCE',     'BTCUSDT', 'USDT', 2, 1,     0.01, 10, 0.01, 2000, 0, 10, 15, 30, true,  now()),
  ('ETHUSD', 'Ethereum',                      'CRYPTO','BINANCE',     'ETHUSDT', 'USDT', 2, 1,     0.01, 100, 0.01, 150, 0, 10, 15, 31, true,  now()),
  ('SOLUSD', 'Solana',                        'CRYPTO','BINANCE',     'SOLUSDT', 'USDT', 2, 1,     0.1, 1000, 0.1, 10, 0, 10, 15, 32, true,  now()),
  ('XRPUSD', 'XRP',                           'CRYPTO','BINANCE',     'XRPUSDT', 'USDT', 4, 1000,  0.01, 100, 0.01, 10, 0, 10, 15, 33, true,  now()),
  -- US stocks: 1 lot = 1 share.
  ('AAPL',   'Apple',                         'STOCK', 'TWELVE_DATA', 'AAPL',    'USD', 2, 1,      1, 1000, 1, 6, 0, 5, 60, 40, false, now()),
  ('MSFT',   'Microsoft',                     'STOCK', 'TWELVE_DATA', 'MSFT',    'USD', 2, 1,      1, 1000, 1, 6, 0, 5, 60, 41, false, now()),
  ('NVDA',   'NVIDIA',                        'STOCK', 'TWELVE_DATA', 'NVDA',    'USD', 2, 1,      1, 1000, 1, 6, 0, 5, 60, 42, false, now()),
  ('TSLA',   'Tesla',                         'STOCK', 'TWELVE_DATA', 'TSLA',    'USD', 2, 1,      1, 1000, 1, 6, 0, 5, 60, 43, false, now()),
  ('AMZN',   'Amazon',                        'STOCK', 'TWELVE_DATA', 'AMZN',    'USD', 2, 1,      1, 1000, 1, 6, 0, 5, 60, 44, false, now()),
  ('GOOGL',  'Alphabet',                      'STOCK', 'TWELVE_DATA', 'GOOGL',   'USD', 2, 1,      1, 1000, 1, 6, 0, 5, 60, 45, false, now()),
  ('META',   'Meta Platforms',                'STOCK', 'TWELVE_DATA', 'META',    'USD', 2, 1,      1, 1000, 1, 6, 0, 5, 60, 46, false, now()),
  -- Indices: 1 lot = 1 USD per index point.
  ('SPX',    'S&P 500',                       'INDEX', 'TWELVE_DATA', 'SPX',     'USD', 2, 1,      0.1, 100, 0.1, 80, 0, 20, 60, 50, false, now()),
  ('NDX',    'Nasdaq 100',                    'INDEX', 'TWELVE_DATA', 'NDX',     'USD', 2, 1,      0.1, 100, 0.1, 200, 0, 20, 60, 51, false, now()),
  ('DJI',    'Dow Jones Industrial Average',  'INDEX', 'TWELVE_DATA', 'DJI',     'USD', 2, 1,      0.1, 100, 0.1, 300, 0, 20, 60, 52, false, now())
ON CONFLICT ("symbol") DO NOTHING;
