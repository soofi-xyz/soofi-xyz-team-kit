"""Lexicon mapping rules for Tarrant municipal permits (property_improvement class).
Only explicit source text drives a value; anything unmapped stays null. No dates are synthesized."""
import re, datetime
TODAY = datetime.date(2026, 11, 27)
EXCLUDE = re.compile(r"rental|garage sale|special event|open records|mobile vendor|massage|license renewal|registration|"
                     r"apartment inspection|vacant building|food|health|alcohol|solicit|peddl|temporary sign|sign - temporary|"
                     r"clean and show|\btent\b|fireworks|parade|block party|contractor reg|consultation|tap fee|receipt|misc insp|alarm permit \(burglar", re.I)
TYPE_RULES = [  # first match wins; tested against "<case type> | <workclass> | <title>"
    (r"solar", "Solar"),
    (r"re-?roof|roof", "Roofing"),
    (r"demoli", "Demolition"),
    (r"fire (alarm|sprinkler|suppression|line)|fire -|sprinkler|underground fire|fire protection|hood suppression", "FireProtectionSystem"),
    (r"irrigation|backflow|lawn sprinkler", "LandscapeIrrigation"),
    (r"swimming pool|pool|spa|hot tub", "PoolSpaInstallation"),
    (r"fence|screening wall", "Fencing"),
    (r"gas (line|test|piping)|gas permit|\bgas\b", "GasInstallation"),
    (r"plumb|water heater|sewer|water line|slab leak|water meter", "Plumbing"),
    (r"mechanic|hvac|furnace|compressor|condenser|air handler|a/c\b", "MechanicalHVAC"),
    (r"electric|generator|panel|service change|charger|power storage|battery", "Electrical"),
    (r"window|door replacement|siding", "ExteriorOpeningsAndFinishes"),
    (r"drive ?approach|driveway", "DrivewayPermit"),
    (r"right of way|row permit|\brow\b", "RightOfWayPermit"),
    (r"tree removal", "VegetationRemoval"),
    (r"water well", "WellPermit"),
    (r"move|relocat", "StructureMove"),
    (r"mobile home|manufactured home", "MobileHomeRV"),
    (r"(new|initial).*(single family|residence|dwelling|duplex|townhome)|residential new|new construction application.*resid|building residential: new construction", "ResidentialConstruction"),
    (r"new commercial|commercial.*new|non-residential new|multi-?family building|commercial: new construction|shell building", "CommercialConstruction"),
    (r"addition", "BuildingAddition"),
    (r"swppp|civil construction|grading|site development|paving|flatwork|retaining wall", "SiteDevelopment"),
    (r"building|remodel|alteration|repair|foundation|accessory|shed|carport|pergola|patio|deck|porch|arbor|finish.?out|rehabilitation|structure", "GeneralBuilding"),
]
ACTION_RULES = [(r"demoli|removal", "Remove"), (r"addition", "Addition"), (r"\bnew\b|new construction|initial", "New"),
                (r"replace|changeout|re-?roof|re-?pipe", "Replacement"), (r"repair", "Repair"), (r"alteration|remodel|finish.?out|rehab", "Alteration")]
STATUS = {"completed": ["finaled", "final", "complete", "completed", "closed", "admin final", "certificate issued", "coo issued", "approved - final", "finalized"],
          "Permitted": ["issued", "issued/open", "approved", "fees paid", "active", "permit issued", "plan review approved"],
          "Planned": ["in review", "submitted", "submitted - online", "fees due", "plan review requires resubmit", "pending", "request", "applied", "processing", "processed", "incomplete"],
          "OnHold": ["on hold", "stop work order", "suspend", "suspended", "hold"],
          "Cancelled": ["void", "withdrawn", "withdrew", "denied", "disapproved", "cancel", "deny", "cancelled", "canceled", "rejected"]}
STATUS_MAP = {s: ("Completed" if k == "completed" else k) for k, v in STATUS.items() for s in v}
def improvement_type(text):
    for pat, val in TYPE_RULES:
        if re.search(pat, text, re.I): return val
    return None
def improvement_action(text):
    for pat, val in ACTION_RULES:
        if re.search(pat, text, re.I): return val
    return None
def improvement_status(s):
    return STATUS_MAP.get((s or "").strip().lower())  # Expired / Closed-Expired / unknown stay null
def iso_date(v, lo=1950):
    """YYYY-MM-DD from an ISO-ish or US date string; implausible values (typos like 1919, 2099) -> None."""
    if not v: return None
    s = str(v).strip()
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s) or None
    if m: y, mo, d = map(int, m.groups())
    else:
        m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})", s)
        if not m: return None
        mo, d, y = map(int, m.groups())
    try: dt = datetime.date(y, mo, d)
    except ValueError: return None
    if y < lo or dt > TODAY + datetime.timedelta(days=31): return None
    return dt.isoformat()
