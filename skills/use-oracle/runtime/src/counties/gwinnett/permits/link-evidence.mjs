/**
 * Measured accuracy of the address link rules on Gwinnett County.
 *
 * Method (2026-11-30): the county's weekly reports print both a case number
 * and a parcel number. For every case number that is also in the county
 * Accela enumeration, the parcel a rule derives from the Accela ADDRESS was
 * compared with the parcel the weekly report PRINTS (truth = printed parcel
 * on the 2026 roll). `n` = truth rows the rule linked, `agree` = same parcel.
 * The truth set is unincorporated county permits; the city sources reuse the
 * rules without a truth set of their own.
 *
 * Source: the measurement run kept with the county's collection work
 * (`measure-all.json`, 2026-11-30); the measuring script is not part of the
 * runtime. Re-measure when the roll, a rule or the address source changes.
 */
export const GWINNETT_LINK_RULE_EVIDENCE = Object.freeze({
  measuredOn: "2026-11-30",
  truth:
    "weekly-report printed parcel on the 2026 roll, joined to the Accela row by case number",
  rules: Object.freeze({
    parcel: { n: null, agree: null, note: "the printed identifier itself; not address-derived" },
    address: { n: 47369, agree: 46955 },
    address_countywide: { n: 47369, agree: 46955, note: "same exact key; measured county-wide" },
    address_loose: { n: 119, agree: 117 },
    address_zip: { n: 10, agree: 10 },
    address_fuzzy: { n: 149, agree: 147 },
  }),
  // measured and left out of the snapshot builder
  notUsed: Object.freeze({
    address_point_layer: { n: 878, agree: 793, reason: "90.3% agreement: below the other rules" },
    address_point_unit: { n: 30, agree: 25, reason: "83% agreement on a small sample" },
  }),
});

export function linkRuleAccuracy(rule) {
  const evidence = GWINNETT_LINK_RULE_EVIDENCE.rules[rule];
  if (!evidence?.n) return null;
  return evidence.agree / evidence.n;
}
