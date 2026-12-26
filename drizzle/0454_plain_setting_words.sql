-- 0454_plain_setting_words: w_rest
-- Words only (WORDS.md chapter 7): the setting SET-14 says what "Provider" and "Mock" mean, and a notification names the goods, because "Selisih transfer"
-- reads as a bank transfer. Keys, option values, bounds and recipients stay. The registry in src/modules/settings/registry.ts holds the same texts
-- (tests/settings compares them).
UPDATE public.setting_defs SET label = 'Metode bayar aktif, penyedia pembayaran online, masa berlaku link bayar',
       spec = jsonb_set(jsonb_set(spec, '{f,1,l}', '"Penyedia pembayaran online"'::jsonb), '{f,1,s,of,0,l}', '"Belum ada (hanya simulasi)"'::jsonb)
 WHERE key = 'SET-14' AND spec #>> '{f,1,k}' = 'provider' AND spec #>> '{f,1,s,of,0,v}' = 'mock';--> statement-breakpoint
UPDATE public.notification_types SET label = 'Barang transfer yang kurang atau rusak belum diputuskan sampai batas waktu' WHERE key = 'transfer_difference_late';
