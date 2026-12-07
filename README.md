# xarid-erp-backend

> Xarid ERP loyihasining API (NestJS) qismi. Ikkinchi qism: [xarid-erp-ui](https://github.com/fazliddinnarkhajayev/xarid-erp-ui).


Import xaridlari moduli: **buyurtma (PO) → amaldagi xarid → kassadan xarid uchun to‘lov → akt sverka**.
Ikki kompaniya bilan ishlaydi (VERO TOOLS, GOZO CERAMICS). Interfeys o‘zbek (lotin) tilida. Kod, baza va API inglizcha.

```
xarid-erp/
├── docker-compose.yml        postgres + backend + ui (nginx)
├── xarid-erp-backend/        NestJS 11 · Knex 3 · PostgreSQL
└── xarid-erp-ui/             React 19 · Vite 6 · TanStack Query · RHF + Zod · Tailwind v4
```

## Tez ishga tushirish (Docker)

```bash
docker compose up --build
```

- UI: http://localhost:8080. API: http://localhost:3200/api (health: `/api/health`).
- Baza bo‘sh bo‘lsa, migratsiya ishlaydi va demo ma’lumot yuklanadi (`SEED_DEMO=1`, default).
- Productionda `SEED_DEMO=` va `JWT_SECRET=...` ni bering.

## Production deploy (GitHub Actions → GHCR → server)

warranty-bot-backend va warranty-hub-admin bilan bir xil usul, o‘sha serverga. `xarid-erp-backend` va `xarid-erp-ui` — **alohida GitHub repo**; har birida `.github/workflows/deploy.yml`, `main` ga push (yoki Actions → Run workflow) qilinganda:

1. **test** — backend: tsc + unit/e2e (vaqtinchalik Postgres); UI: tsc + vitest. Yiqilsa deploy bo‘lmaydi.
2. **build** — Docker image → `ghcr.io/<owner>/xarid-erp-backend:latest` / `xarid-erp-ui:latest`.
3. **deploy** — SSH: `xarid-erp` docker tarmog‘i (bo‘lmasa yaratiladi), eski konteyner o‘chiriladi, yangisi ishga tushadi.

| Konteyner | Port (server) | Vazifa |
|---|---|---|
| `xarid-erp-backend` | `127.0.0.1:3200` (ichkarida ham 3200) | API. Ishga tushganda migratsiyalar avtomatik (`migrate.js`); xato bo‘lsa deploy log bilan yiqiladi |
| `xarid-erp-ui` | `3130` → 80 | nginx: SPA + `/api/*` → `xarid-erp-backend:3200` (tarmoq ichida; bir origin, CORS kerak emas) |

Mavjud konteynerlar (`warranty-backend` :3000, `warrant-ui` :3030) bilan to‘qnashmaydi.

**GitHub Secrets** (har bir repo’da alohida):
- ikkalasida: `SSH_HOST`, `SSH_USER`, `SSH_PRIVATE_KEY` (warranty repo’lardagi bilan bir xil);
- backend: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `JWT_SECRET` (uzun tasodifiy satr), ixtiyoriy `JWT_EXPIRES_IN` (default 12h), `CORS_ORIGIN` (faqat UI boshqa domendan to‘g‘ridan-to‘g‘ri API chaqirsa).
  Postgres shu serverning o‘zida bo‘lsa `DB_HOST=host.docker.internal` (konteynerda `localhost` — konteynerning o‘zi). Postgres’da `listen_addresses`/`pg_hba.conf` docker tarmog‘idan (172.16.0.0/12) ulanishga ruxsat bersin.

**Birinchi marta:**
1. Bazani yarating (bir marta): `createdb xarid_erp` (yoki `CREATE DATABASE xarid_erp OWNER ...;`). Jadval, rollar, valyuta, birlik va moddalar migratsiya bilan keladi; demo seed prod’da **yo‘q** (`SEED_DEMO=` bo‘sh).
2. Backend repo’ni push qiling (UI’dan oldin), so‘ng UI repo’ni.
3. Administrator yarating (parol shell tarixida qolmasligi uchun env orqali):
   ```bash
   sudo docker exec -it -e ADMIN_PASSWORD='KuchliParol123' xarid-erp-backend      node scripts/create-admin.js --login admin --name "Administrator"
   ```
   Shu buyruq parolni tiklash uchun ham ishlaydi; `--list` — foydalanuvchilar ro‘yxati.
4. Kirgach: Ma’lumotnomalar → Kompaniyalar (yaratuvchiga avtomatik biriktiriladi), omborlar, kassalar; Rollar va Foydalanuvchilar.
5. Domen: serverdagi reverse proxy’da (warranty uchun qanday bo‘lsa) domenni `http://127.0.0.1:3130` ga yo‘naltiring va SSL qo‘ying.

Loglar: `sudo docker logs -f xarid-erp-backend`, `sudo docker logs -f xarid-erp-ui`.

## Lokal ishlab chiqish

Talab: Node 22+ va PostgreSQL 14+. Bazani `docker compose up postgres` bilan ko‘tarish mumkin, u 5433-portda ochiladi.

```bash
# Backend
cd xarid-erp-backend
cp .env.example .env          # DB_* ni o‘z bazangizga moslang
npm install
npm run db:reset              # rollback → migrate → seed
npm run start:dev             # http://localhost:3200/api

# Frontend (alohida terminalda)
cd xarid-erp-ui
npm install
npm run dev                   # http://localhost:5173, /api → localhost:3200 proxy
```

### Seed (`npm run seed`, `db:reset`)

Boshlang‘ich ma’lumotlar: ma’lumotnomalar (valyuta, birlik, mamlakat, xarajat moddalari va turlari), 2 kompaniya (VERO TOOLS, GOZO CERAMICS), rollar, 5 ta’minotchi, 15 mahsulot, 3 ombor, 3 kassa va **bitta foydalanuvchi — `admin` / `demo1234`** (Administrator, faqat dev). Buyurtma, xarid va kassa hujjatlari yo‘q — toza boshlanadi.

To‘liq demo stsenariy (qo‘shimcha 4 foydalanuvchi: `dilnoza`, `bekzod`, `malika`, `sardor`; 13 buyurtma, 10 xarid, 13 kassa operatsiyasi) — `src/database/fixtures/demo.ts` → `seedDemo`, e2e testlar ishlatadi.

Login sahifasida test foydalanuvchilar ko‘rsatilmaydi. Prod’da seed ishlatilmaydi — administratorni `scripts/create-admin.js` bilan yarating.

## Arxitektura

### Backend: modullarga asoslangan

```
src/
├── common/      errors (BusinessException → {error:{code,message,field}}), ZodValidationPipe,
│                AuthGuard + @RequirePermissions/@Public/@CurrentUser, money (decimal.js), list utils
├── database/    knex provider, migrations, seeds, migrate.ts (prod)
└── modules/
    ├── core             AuditService, NumberingService (PO-/IN-/KS-), LedgerService
    ├── auth             login, me (JWT)
    ├── companies, users, roles (RBAC), references (valyuta, kategoriya, ombor)
    ├── suppliers, products
    ├── purchase-orders  buyurtma: qoralama → tasdiqlangan → bekor; bajarilish SQL’da hisoblanadi
    ├── purchases        amaldagi xarid: qoralama → postlangan → bekor (storno)
    ├── cash             kassalar, kirim-chiqim operatsiyalari
    └── reports          akt sverka, ta’minotchi balanslari
```

Har modulda `*.controller.ts`, `*.service.ts`, `*.dto.ts` (zod) va kerak bo‘lsa `*.domain.ts` (sof biznes qoidalari) bor.

### Frontend: feature-based

```
src/
├── lib/            api klient, tiplar, format, useListState (filtr URL’da), refs (ma’lumotnoma hook’lari)
├── auth/           AuthProvider: token, joriy kompaniya, ruxsatlar (can)
├── components/     ui (Modal, Toast, Dialogs, DateInput…), list (BarHeader, FilterPanel, SortTh, Pager, RowMenu), layout
└── features/       orders · purchases · cash · suppliers · products · reports · settings · auth
```

Ro‘yxatlar bir xil andozada qurilgan: sarlavha va segment, yig‘iladigan filtr paneli, saralanadigan jadval, ⋮ amallar menyusi, sahifalash va Excel (.xlsx) eksport — `lib/xlsx.ts`, kutubxonasiz; mintaqa sozlamasidagi ajratgichga bog‘liq emas.

## Biznes qoidalari

- **Hujjatlar alohida**: buyurtma qarz yaratmaydi. Qarzni faqat **postlangan xarid** yaratadi. To‘lov kassada yoziladi.
- **Buyurtmasiz xarid** ham mumkin: kompaniya, ta’minotchi, valyuta va mahsulot qatorlari to‘g‘ridan-to‘g‘ri kiritiladi (`orderId: null`). Postlash, qarz, to‘lov va storno qoidalari bir xil; buyurtma qoldig‘i tekshiruvi faqat buyurtmali xaridda.
- **Ortiqcha xarid taqiqlanadi** (buyurtma asosidagi xaridda): xarid miqdori ≤ buyurtma qatorining qoldig‘i. Postlashda buyurtma qatori `FOR UPDATE` bilan bloklanadi va qoldiq qayta tekshiriladi, shuning uchun parallel postlash ham ortiqcha xaridga olib kelmaydi.
- **Ledger faqat qo‘shiladi** (`supplier_ledger_entries`). Bekor qilish yozuvni o‘chirmaydi, teskari (storno) yozuv qo‘shadi. Bitta hujjatga bitta yozuv turi kafolatlangan (unique `doc_type, doc_id, entry_type`), shuning uchun takroriy post `409 ALREADY_POSTED` qaytaradi.
- **Balans belgisi**: manfiy = ta’minotchiga qarzimiz, musbat = ortiqcha to‘lov (faqat eski ma’lumotlarda bo‘lishi mumkin). Balans har bir kompaniya × ta’minotchi × valyuta uchun alohida. Valyutalar o‘zaro qo‘shilmaydi.
- **Tahrirlash istalgan holatda**: buyurtma (qoralama, tasdiqlangan, bekor qilingan) va xarid (qoralama, postlangan, bekor qilingan) to‘liq tahrirlanadi. Faqat ma’lumot yaxlitligi uchun cheklovlar bor:
  - *Buyurtmada barcha maydonlar o‘zgaradi.* Xarid bo‘lsa ta’minotchi, valyuta va qator mahsuloti xaridlarga ham ko‘chiriladi (postlanganlarida ledger ham). Cheklovlar: xaridga to‘lov bo‘lsa ta’minotchi va valyuta o‘zgarmaydi; faol xarid bo‘lsa kompaniya o‘zgarmaydi; xaridda ishlatilgan qator o‘chirilmaydi va miqdori xarid qilingandan (postlangan + qoralama) kam bo‘lmaydi.
  - *Postlangan xarid*: ledger’dagi `PURCHASE` yozuvi yangi summa, ta’minotchi va sana bilan qayta yoziladi; buyurtma qoldig‘i xaridning o‘z miqdorini hisobga olmay tekshiriladi. To‘lov bo‘lsa ta’minotchi, valyuta va kompaniya o‘zgarmaydi, summa to‘langandan kam bo‘lmaydi. Xarajati bo‘lsa kompaniya o‘zgarmaydi.
  - *Bekor qilingan postlangan xarid*: `PURCHASE` va `PURCHASE_REVERSAL` birga yangilanadi, balans 0 qoladi.
- **Ta’minotchiga to‘lov** (kassa → chiqim): ikki xil.
  - *Xarid uchun to‘lov* (`purchaseId`): xaridning to‘lanmagan qoldig‘idan oshmaydi, postlashda shu xaridga avtomatik taqsimlanadi (`payment_allocations`).
  - *Ta’minotchiga to‘lov* (tizim moddasi `SUPPLIER`, `supplierId`): xaridga bog‘lanmaydi, faqat ta’minotchi qarzini kamaytiradi (ledger `PAYMENT`, +). Qarz bo‘lmasa, balans musbat bo‘ladi (avans).
  - Qo‘lda taqsimlash va "Avansdan qoplash" yo‘q.
- **Ta’minotchilar yagona ro‘yxat**: bitta ta’minotchi buyurtma/xaridda ham, xarid xarajatida ham (logistika, bojxona brokeri va h.k.) tanlanadi; balans va akt sverka umumiy ledger’da.
  - Xarid xarajatida ta’minotchi majburiy. Xarajat yaratilsa ledger’da `EXPENSE` (−, qarzimiz) yoziladi; tahrirlansa yozuv qayta yoziladi; bekor qilinsa `EXPENSE_REVERSAL` (+).
  - "Xarid xarajati uchun to‘lov" postlansa `PAYMENT` (+), ya’ni qarz kamayadi; bekor qilinsa `PAYMENT_REVERSAL`.
  - Ta’minotchisiz eski xarajatlar ledger’ga ta’sir qilmaydi.
  - To‘lovi bor xarajatning ta’minotchisi, valyutasi va turi o‘zgarmaydi.
- **Valyuta kursi (USD ga nisbatan)**: Ma’lumotnomalar → Valyutalar’da `usd_rate` = 1 USD necha birlik (USD — doim 1; bo‘sh bo‘lsa USD ekvivalenti ko‘rsatilmaydi).
  - Xarid va xarid xarajati yaratilganda joriy kurs hujjatga yoziladi (snapshot); kurs keyin o‘zgarsa eski hujjatlar o‘z kursida qoladi. Valyuta almashsa — yangi joriy kurs. Kursi yo‘q eski hujjatlarda joriy kurs olinadi.
  - Xarid formasida va kartasida har qator narxining USD dagisi va jami USD da; xaridlar jadvalida summa ostida kichik USD summa. Valyuta USD bo‘lsa qo‘shimcha USD ko‘rsatilmaydi.
- **Kassa formasi**: ta’minotchi tanlanganda shu kassa kompaniyasidagi valyuta bo‘yicha balans ko‘rsatiladi (− qizil — qarzimiz, + yashil — avans), `GET /suppliers/:id/balances` (`payments.read` yoki `suppliers.read`).
- **Mahsulot**: SKU va tavsiya narx ixtiyoriy.
- **Buyurtma yetkazish muddati**: jadvalda yetkazish sanasi ostida necha kun qolgani — 10 kundan ko‘p yashil, 4–10 sariq, 1–3 och qizil, bugun yoki o‘tib ketgan to‘q qizil (bekor qilingan va to‘liq xarid qilinganlarda ko‘rsatilmaydi).
- **Kirim turlari** (kassa → kirim):
  - *Oddiy kirim* (`GENERAL_INCOME`): hech kimga bog‘lanmaydi, tavsif majburiy.
  - *Mijozdan to‘lov* (`CLIENT_PAYMENT`, `clientId`): kassaga +, ledger’ga ta’sir qilmaydi. Mijozlar "Mijozlar" bo‘limida yuritiladi (`clients.read` / `clients.manage`).
  - *Ta’minotchidan vozvrat* (`SUPPLIER_REFUND`, `supplierId`): kassaga +, ledger’da `REFUND` (−), ya’ni bizning qarzimiz oshadi yoki avans kamayadi.
- **Bekor qilish tartibi**: to‘lovi bor xarid bekor qilinmaydi (`HAS_ALLOCATIONS`) — avval kassada to‘lov bekor qilinadi. To‘lov bekor qilinganda uning barcha taqsimotlari avtomatik qaytariladi va ledger’ga storno yoziladi.
- **Kassa**: chiqim qoldiqdan oshmaydi (`INSUFFICIENT_FUNDS`, kassa qatori `FOR UPDATE` bilan bloklanadi). Kassa bo‘limidan faqat **umumiy kirim** va **umumiy chiqim** kiritiladi, tavsif majburiy (boshlang‘ich qoldiq ham umumiy kirim sifatida). Xarid to‘lovlari xarid bo‘limidan.
- **Ma’lumotnomalar** (`/references`): kompaniyalar, omborlar, kassalar, kategoriyalar, o‘lchov birliklari, valyutalar, mamlakatlar, xarajat moddalari, foydalanuvchilar, rollar. O‘chirilmaydi — faolsizlantiriladi. Valyuta/birlik kodi o‘zgarmaydi; ishlatilgan valyuta yoki birlikning aniqligi (kasr xonalari) o‘zgarmaydi. Valyuta aniqligi va birliklar bazadan olinadi (yangi valyuta qo‘shilsa darhol ishlaydi). Miqdor birlik aniqligidan oshmaydi (`QTY_PRECISION`: dona — butun son). Umumiy chiqimda xarajat moddasi majburiy. Xarajat moddasining `code` (masalan `CUSTOMS`) — dastur shartlari uchun enum: yaratishda majburiy, noyob, keyin o‘zgarmaydi (baza triggeri bilan ham); shartlarda nom emas, `EXPENSE_CODES` ishlatilsin. `system` moddalar (hozircha `PURCHASE` — "Xarid uchun to‘lov") faolsizlantirilmaydi.
- **Kassa chiqimi → xarid**: chiqimda "Xarid uchun to‘lov" moddasi tanlansa, kassa kompaniyasi va valyutasidagi to‘lanmagan postlangan xaridlar ro‘yxati chiqadi (`GET /cash/payable-purchases?accountId=`); tanlanganda summa xaridning to‘lanmagan qoldig‘idan to‘ldiriladi. Saqlanganda `SUPPLIER_PAYMENT` + `purchase_id` bo‘ladi: postlashda ta’minotchi qarzi kamayadi va summa shu xaridga avtomatik taqsimlanadi; bekor qilinsa taqsimot va ledger storno qilinadi. Summa to‘lanmagan qoldiqdan oshmaydi (`EXCEEDS_PURCHASE`). Xarid sahifasidagi "To‘lash" ham shu yo‘l bilan bitta so‘rovda ishlaydi.
- **Xarid xarajatlari** (transport, bojxona...): turlari alohida ma’lumotnomada (`purchase_expense_types`, kod o‘zgarmas). Xarid kartasidagi "Xarajat qo‘shish" **majburiyat** yaratadi (`purchase_expenses`, raqami `XR-…`, o‘z valyutasida) — kassaga ta’sir qilmaydi. To‘lash: Kassa → Chiqim → "Xarid xarajati uchun to‘lov" (tizim moddasi `PURCHASE_EXPENSE`) → kassa kompaniyasi va valyutasidagi to‘lanmagan xarajatlar ro‘yxati (`GET /cash/payable-expenses?accountId=`) → tanlanganda summa qoldiqdan to‘ldiriladi. Kassa yozuvi `PURCHASE_EXPENSE` + `purchase_expense_id`; postlanganda kassa qoldig‘i kamayadi, ta’minotchi qarzi o‘zgarmaydi. Qisman to‘lash mumkin, qoldiqdan oshmaydi (`EXCEEDS_EXPENSE`). To‘lovi bor xarajat bekor qilinmaydi (`HAS_PAYMENTS`), valyutasi/turi o‘zgarmaydi, summasi to‘langandan kam bo‘lmaydi.
- **Kompaniya doirasi**: foydalanuvchi faqat biriktirilgan kompaniyalar ma’lumotini ko‘radi va o‘zgartiradi.
- **Pul** `numeric(18,2)` turida saqlanadi, hisob decimal.js bilan yuritiladi. Aniqlik: UZS 0 xona, USD/CNY 2 xona.
- **Audit**: har bir yaratish, o‘zgartirish, postlash va bekor qilish `audit_logs` jadvaliga yoziladi va hujjatning "Tarix" bo‘limida ko‘rinadi.

### Rollar va ruxsatlar (RBAC)

- **Ruxsatlar katalogi** kodda (`common/auth.constants.ts` → `PERMISSION_GROUPS`): har bir ruxsat endpoint’dagi `@RequirePermissions(...)` va UI’dagi `can(...)` ga mos. Yangi funksiya qo‘shilsa ruxsat shu yerga qo‘shiladi.
- **Rollar bazada** (`roles`, `role_permissions`): Ma’lumotnomalar → Rollar (`roles.manage`) bo‘limida rol yaratiladi, nomi/tavsifi beriladi va ruxsatlar guruhlar bo‘yicha belgilanadi. Foydalanuvchiga rol Foydalanuvchilar bo‘limida beriladi (`users.role_id`, FK).
- **Bo‘limlar ko‘rinishi ruxsatga bog‘liq**: har bo‘limning "Ko‘rish (bo‘lim)" ruxsati bor (`orders.read`, `purchases.read`, `payments.read`, `suppliers.read`, `products.read`, `reports.read`, `references.read`). Ruxsat bo‘lmasa bo‘lim menyuda ko‘rinmaydi, URL bilan kirilsa "ruxsat yo‘q" chiqadi, API 403 qaytaradi. Bosh sahifa — foydalanuvchiga ochiq birinchi bo‘lim. Formalardagi tanlash ro‘yxatlari (`/suppliers/options`, `/products/options`, lug‘atlar) har qanday kirgan foydalanuvchiga ochiq.
- **To‘lov va xarajat ruxsatlari alohida**: `purchases.pay` — xarid uchun to‘lov (kassa `SUPPLIER_PAYMENT`), `purchase_expenses.manage` — xarid xarajatini qo‘shish/tahrirlash/bekor qilish, `purchase_expenses.pay` — xarajatni to‘lash (kassa `PURCHASE_EXPENSE`), `payments.create` — faqat umumiy kirim/chiqim. Qoralamani boshqa turga o‘zgartirib ruxsatni chetlab o‘tib bo‘lmaydi (eski va yangi tur tekshiriladi). Postlash hammasi uchun `payments.post`.
- **Darhol kuchga kiradi**: guard har so‘rovda rol ruxsatlarini bazadan o‘qiydi; UI oynaga qaytilganda profilni yangilaydi.
- **Himoyalar**: Administrator — tizim roli (barcha ruxsatlar avtomatik, o‘zgartirilmaydi, o‘chirilmaydi: `SYSTEM_LOCKED`); foydalanuvchisi bor rol o‘chirilmaydi (`ROLE_IN_USE`); o‘z rolidan `roles.manage` ni olib bo‘lmaydi va o‘z rolini almashtirib bo‘lmaydi (`SELF_LOCKOUT`); rol nomi noyob (registr farqsiz).
- API: `GET /roles/permissions`, `GET /roles`, `POST /roles`, `PATCH /roles/:id`, `DELETE /roles/:id`.

Boshlang‘ich rollar (seed/migratsiya): Administrator, Xarid menejeri, Kassir, Buxgalter, Kuzatuvchi — ruxsatlari avvalgi kodlangan rollar bilan bir xil.

## Demo stsenariy (PO-001)

E2e testlardagi demo holat (`seedDemo`, oddiy seed’da yo‘q): **PO-001** buyurtmasida Shanghai Tools’dan 1000 dona drel, 5 USD dan. 800 donasi xarid qilingan, qoldiq 200. VERO bo‘yicha qarz 3 240 USD. Har bir to‘lov bitta xaridga bog‘langan.

1. `dilnoza` → Xaridlar → **Yangi xarid** → PO-001 → 201 dona kiritiladi. Natija: *"Buyurtma qoldig‘i 200"*, saqlash rad etiladi (`QTY_EXCEEDS_REMAINING`).
2. 200 dona → **Saqlash va postlash**. Natija: IN-011 yaratiladi, PO-001 "To‘liq xarid qilingan" holatiga o‘tadi, qarz −4 240 USD bo‘ladi.
3. `bekzod` → IN-011 → **To‘lov qilish** → 1 000 USD (yoki Kassa → Chiqim → "Xarid uchun to‘lov" → IN-011). Natija: xarid "To‘langan", qarz −3 240 USD.
4. `malika` → Hisobotlar → Akt sverka (VERO, Shanghai Tools, USD). Ko‘rinadi: boshlang‘ich qoldiq, xarid va to‘lov qatorlari, yakuniy qoldiq.
5. IN-011 ni bekor qilishga urinish → *"avval to‘lovlarni kassada bekor qiling"*. Kassada to‘lov bekor qilinadi, keyin xarid bekor qilinadi. Natija: storno yoziladi, qarz yana 3 240 USD, PO-001 yana "Qisman xarid qilingan".

Bu stsenariy e2e testda avtomatik tekshiriladi.

## Testlar

```bash
cd xarid-erp-backend
npm run test:unit             # domen qoidalari (yaxlitlash, jami, holatlar)
npm run test:e2e              # haqiqiy PostgreSQL: <DB_NAME>_test bazasi (avval yarating)
npm test                      # hammasi

cd xarid-erp-ui
npm test                      # vitest: format/hisob funksiyalari
npm run build                 # tsc + vite build
```

E2e testlar demo stsenariyni, takroriy postni, xaridsiz to‘lov taqiqini, to‘lovi bor xaridni bekor qilish taqiqini, parallel postlashni, akt sverkani, kassa qoidalarini, ruxsatlar va kompaniya doirasini hamda buyurtma hayot siklini qamrab oladi.

## API qisqacha

Barcha endpointlar `/api` ostida, `Authorization: Bearer <token>` bilan chaqiriladi.

Ro‘yxat endpointlari quyidagi parametrlarni qabul qiladi:
- `page`, `size`
- `sort=field:asc|desc`
- filtrlar

Ular `{items,total,page,size,stats}` qaytaradi. Xatolar `{error:{code,message,field?}}` ko‘rinishida keladi:

| HTTP | Ma’nosi |
|---|---|
| 400 | Validatsiya xatosi |
| 401 / 403 | Autentifikatsiya yoki ruxsat yo‘q |
| 404 | Topilmadi |
| 409 | Holat ziddiyati |
| 422 | Biznes qoidasi buzildi |

| Modul | Endpointlar |
|---|---|
| Auth | `POST /auth/login`, `GET /auth/me` |
| Buyurtmalar | `GET/POST /purchase-orders`, `GET/PATCH /purchase-orders/:id`, `PATCH :id/info`, `POST :id/confirm`, `POST :id/cancel` |
| Xaridlar | `GET/POST /purchases`, `GET/PATCH /purchases/:id`, `POST :id/post`, `POST :id/cancel` |
| Kassa | `GET/POST /cash/accounts`, `PATCH /cash/accounts/:id`, `GET/POST /cash/transactions`, `GET/PATCH /cash/transactions/:id`, `POST :id/post`, `POST :id/cancel` |
| Hisobotlar | `GET /reports/reconciliation?companyId&supplierId&currency&from&to`, `GET /reports/supplier-balances` |
| Ma’lumotnomalar | `/suppliers`, `/products`, `/warehouses`, `/currencies`, `/categories`, `/companies`, `/users` |
