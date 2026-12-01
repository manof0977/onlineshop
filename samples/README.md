# SYNTHETIC sample files — NOT real market research

Every file in this folder contains **invented demonstration data** so you can explore the full
pipeline (import → scan → match → cost → score → report → budget) without live source access.

**Always tick "Mark as synthetic/demo data" when importing these.** Records then carry
`is_demo=true` and render a violet **DEMO DATA** tag across the UI, and exports flag them.
Never use these numbers for purchasing decisions.

Suggested order (all via the UI):
1. Settings → FX·Customs·Shipping → import `synthetic_fx.csv`, `synthetic_customs.csv`,
   `synthetic_shipping.csv` (or use the bulk CSV panels there).
2. Trends → import `synthetic_trends.csv`.
3. Nepal Market Research → import `synthetic_marketplace.csv` (demo ✔).
4. China Suppliers → import `synthetic_suppliers.csv` (demo ✔).
5. Scan Now → depth Balanced, threshold 0 → watch Live Research Activity.
6. Opportunities → open a product → matches, scenarios, score explanation.
7. Budget Planner → create a basket, add 2–3 products.
8. Reports → export Excel/CSV.
