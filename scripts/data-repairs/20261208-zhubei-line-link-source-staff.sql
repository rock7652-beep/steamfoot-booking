-- 竹北 80 位既有會員：LINE 通知綁定來源 NULL → STAFF（比照 2026-12-06 台中／新竹／竹北放寬）
-- 只在取得使用者正式授權後執行。單一交易；id 清單＋原值條件＋筆數保護；任何不符即整筆回復。
-- 不改 lineUserId、通知對象、手機、會員關聯、登入帳號。
-- 名單條件（2026-12-08 正式唯讀盤查）：竹北、LINKED、未合併、來源 NULL、帳號 ACTIVE 且為 CUSTOMER、
-- 有中央 LINE 登入但其 ID 與通知對象不同（竹北官方帳號屬店家 Provider，ID 必然不同）；
-- 排除：通知對象 ID 屬其他使用者的登入或身分連結（2 位）、通知對象重複、同店多筆會員、待核對登入申請。
-- 執行者：將 :actor 換成執行授權者的 User id（AuditLog 必填）。

BEGIN;
CREATE TEMP TABLE repair_ids(id text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO repair_ids(id) VALUES
  ('cmoj9q25a0001jr04l7aactev'),
  ('cmojhbmf40003l104dr8rnb8y'),
  ('cmojqgu830006ky045c47dd13'),
  ('cmojv5btr0001jo04kdlsg99b'),
  ('cmojy74oe0001jo04um0qb7at'),
  ('cmojyou870001l704jvfj672l'),
  ('cmom8hn7e0001l504o32tbpqk'),
  ('cmomcpxap0001jy04n24ewviv'),
  ('cmomusj350002l8049nxkc7v0'),
  ('cmopqnodj0002jl043tqmcvhn'),
  ('cmosk1qbt0001l8040ss7ewvo'),
  ('cmotpx6nd0002ju04zcfuytak'),
  ('cmotv02uv0001jr04c5txmlrz'),
  ('cmowcxk0t0001jm04ixjzzt0s'),
  ('cmoxxtf100002io042siice1f'),
  ('cmozq3cbw0007jr042s9ljswf'),
  ('cmp2fivhy0002l804r32eh3sv'),
  ('cmp3ia6xx0002kz04yqvmg4jc'),
  ('cmpavqccm0002i8041w58q1r6'),
  ('cmpch9iby000blb04k3amvqsc'),
  ('cmpcn0j9c0001ie04019j1z1t'),
  ('cmpe7bnmb0002l104ez69q109'),
  ('cmpgafe330001jm04q94shhju'),
  ('cmpjxfguw0001l604gr3jxt27'),
  ('cmpqxf59l0001ky04ewpii0yd'),
  ('cmpuq9nzh0002l7045vjrgmuy'),
  ('cmpxsdjmz000dl804h5rdfkjf'),
  ('cmq9f6ndz0002kz04vm8b1s66'),
  ('cmqaf9tnt0002jg047hvdtws8'),
  ('cmqvro5zz0001jo04p0uueo5g'),
  ('cmqvrpsca0007jx04mb184ny9'),
  ('cmr9x7ncm0001kz04q53mn6yn'),
  ('cmrk70ysf000nl2047iq7xrcx'),
  ('cmroqxgna0005jm04y6w5tsa7'),
  ('cmrot7n3g0001kz04l83dh7ox'),
  ('cmruffjbw0001kz04o2jo6o7c'),
  ('cmrw1s51i0001l104i3fbcdmi'),
  ('cmrzt75y80001jo045kr0rtiy'),
  ('cms5v0m1m0001l6045o5halge'),
  ('cms5v5j0i0001ib049g578anw'),
  ('cms933hkr0001k104ufe2q1pd'),
  ('cms9q6xkh0003ld04gaye0m1o'),
  ('cms9qp67q0001jp048lpuqn10'),
  ('cmsaisgjv0001l5043gdhixpr'),
  ('cmscg92vz0001ky04v0zrvk53'),
  ('cmsfix10p0001l504hy8akltm'),
  ('cmsnfhtvk0001jx0449sbm4ku'),
  ('cmspmp9es0001l304a66vxlnd'),
  ('cmsr3um2t0001lb04r02fz1ei'),
  ('cmsv5kqmw0001jr048l6n5ofc'),
  ('cmsy7oibw000bjm04dwhsg0xm'),
  ('cmsyczdv90001l7040h6c0cub'),
  ('cmt0tu1c50001l504bljg5a8m'),
  ('cmt36d0ls0001kz04q08smjy3'),
  ('cmt6hqr1q0001id041cfzanrp'),
  ('cmt82d8ec0001js04eorafsc5'),
  ('cmt83saow0006k304o448xb1q'),
  ('cmta3fzii0001ld04qqn11cx4'),
  ('cmthvqfti0002jr042nm6ovxt'),
  ('cmtmgluns0001la04476ofhsc'),
  ('cmtrb3kob0001l704csbe5tcd'),
  ('cmtsgwbky0003jr04n0hkutbx'),
  ('cmtsi75hi0001l204rcgdtb3x'),
  ('cmu1bcz4t0002jk040l7g1xpg'),
  ('cmu3hib380007l504evqkklf0'),
  ('cmu6tji2y0001l3042duchvgw'),
  ('cmue1qcgz0001ic04wiazsz5w'),
  ('cmugq7l4e0001l8047rebzngz'),
  ('cmutcts140001l204z7btrunx'),
  ('cmuuqcs300001k106ru28eco7'),
  ('cmuw6hmtt0001l9047h735thy'),
  ('cmuwi62es0001lc04g6mw9hze'),
  ('cmuxjxtn00002lh065ez7lbhf'),
  ('cmv5zjq36000ck206ns3gw5vc'),
  ('cmw1xs2290004jr08e8l8sd0a'),
  ('cmw8q5m38000ejt08ry7vsvw1'),
  ('cmwdfxn8a000il50824btwwfp'),
  ('cmwzu5ynb0001l808n0b7dhdz'),
  ('cmx5nhpij000ckw08sb8ripir'),
  ('cmx5snxn00007l808h2umhzv5');

-- 執行前重新核對：每位仍符合全部條件，否則中止。
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM "Customer" c JOIN repair_ids r ON r.id=c.id JOIN "Store" s ON s.id=c."storeId"
  WHERE s.slug='zhubei' AND c."lineLinkStatus"='LINKED' AND c."mergedIntoCustomerId" IS NULL AND c."lineUserId" IS NOT NULL AND c."lineLinkSource" IS NULL
    AND EXISTS(SELECT 1 FROM "User" u WHERE u.id=c."userId" AND u.status='ACTIVE' AND u.role='CUSTOMER')
    AND NOT EXISTS(SELECT 1 FROM "Account" a WHERE a.provider='line' AND a."providerAccountId"=c."lineUserId" AND a."userId"<>c."userId")
    AND NOT EXISTS(SELECT 1 FROM "CustomerIdentityLink" l WHERE l.provider='line' AND l."providerAccountId"=c."lineUserId" AND l."userId"<>c."userId")
    AND NOT EXISTS(SELECT 1 FROM "Customer" o WHERE o."lineUserId"=c."lineUserId" AND o.id<>c.id AND o."mergedIntoCustomerId" IS NULL)
    AND NOT EXISTS(SELECT 1 FROM "StoreCustomerRequest" q WHERE q."customerId"=c.id AND q.category='MEMBER_LOGIN_REVIEW' AND q.status<>'DONE');
  IF n <> 80 THEN RAISE EXCEPTION 'precheck % <> 80', n; END IF;
END $$;

WITH changed AS (
  UPDATE "Customer" c SET "lineLinkSource"='STAFF'
  FROM repair_ids r WHERE c.id=r.id AND c."lineLinkSource" IS NULL
  RETURNING c.id, c."storeId")
INSERT INTO "AuditLog"(id, "actorUserId", source, "storeId", module, "targetType", "targetId", action, summary, "beforeJson", "afterJson")
SELECT 'lls-20261208-' || id, :'actor', 'SYSTEM', "storeId", 'STEAM', 'Customer', id, 'LINE_LINK_SOURCE_REPAIR',
  '既有 LINE 通知綁定認定為門市信任（2026-12-08 使用者授權）', '{"lineLinkSource":null}', '{"lineLinkSource":"STAFF"}'
FROM changed;

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM "AuditLog" WHERE id LIKE 'lls-20261208-%';
  IF n <> 80 THEN RAISE EXCEPTION 'changed % <> 80', n; END IF;
END $$;
COMMIT;

-- 回復（同一份名單，只回復本次改過且仍為 STAFF 者）：
-- BEGIN;
-- UPDATE "Customer" c SET "lineLinkSource"=NULL FROM "AuditLog" a
--   WHERE a.id LIKE 'lls-20261208-%' AND a."targetId"=c.id AND c."lineLinkSource"='STAFF';
-- -- 核對筆數 = 80 後 COMMIT；稽核列保留作為歷史。
-- COMMIT;
