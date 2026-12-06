"""Refresh only the manually reviewed, public residential evidence (not city assets)."""
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import subprocess
from urllib.parse import urlencode

from building_truth import registry_url


CACHE = Path(__file__).with_name("approved_nearby_evidence.json")
XPLAN = "https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/Xplan/MapServer"
PLAN = "355-0898726"
PROJECT = 9144
PLAN_URL = "https://mavat.iplan.gov.il/SV4/1/3005093478/310"
REGULATIONS = "https://apps.land.gov.il/IturTabotData/takanonim/haifa/3051744.pdf"
# Approved print 20 (not the deposited -h print 18), Table 5 p.12, cell 760.
PDF_HASH = "458f44708dd1a1930c227648a6c30ba3fed593bfba9c8cef4203a4f7ec2e44b2"
REGISTRY_FIELDS = ("_id,project_id,building_id,designation_id,building_count,designation_count,municipality_name,"
                   "main_use_name,standard_designation_name,project_halted,certification_status,certificate_date_a,"
                   "building_street,building_address_number,floors_above_ground,X,Y")


def xplan_query(layer, **params):
    return f"{XPLAN}/{layer}/query?" + urlencode({**params, "f": "pjson"}, safe=",")


CELL_QUERY = xplan_query(4, objectIds=222347, outFields="objectid,mp_id,pl_number,pl_id,station_desc,"
                         "pl_tasrit_prn_version,mavat_name,num", outSR=2039, returnGeometry="true")
PLAN_QUERY = xplan_query(1, where=f"pl_number='{PLAN}'", outFields="pl_number,pl_id,mp_id,pl_name,station_desc,"
                         "pl_date_8,pl_order_print_version,pl_tasrit_prn_version", returnGeometry="false")
REGISTRY_QUERY = registry_url(project_id=PROJECT) + "&fields=" + REGISTRY_FIELDS
ADDRESS_ITEM = "https://www.arcgis.com/home/item.html?id=ddad09d2325c4043b2f07f734308dafa"


def download(url):
    # The XPLAN server supports Windows system TLS. Never disable certificate checks.
    from requests.utils import requote_uri
    return subprocess.check_output(["curl", "-fsSL", "--max-time", "40", requote_uri(url)])


def refresh():
    from fetch_building_truth import ADDRESS_LAYER

    def one_feature(url):
        result = json.loads(download(url))
        if result.get("exceededTransferLimit"):
            raise ValueError("Incomplete ArcGIS response")
        feature, = result["features"]
        return result, feature

    data = json.loads(download(REGISTRY_QUERY))
    if not data["success"] or data["result"]["total"] != 1:
        raise ValueError("Registry project no longer has one unique building/designation; review it")
    row, = data["result"]["records"]
    _, address = one_feature(ADDRESS_LAYER + "/query?" + urlencode({
        "where": "SETL_CODE=2100 AND HOUSE_NUM=59 AND STR_NAME='ז''בוטינסקי'",
        "outFields": "OBJECTID,SETL_CODE,STR_NAME,HOUSE_NUM,ADRPT_EAST,ADRPT_NRTH", "returnGeometry": "false", "f": "json"}))
    _, plan = one_feature(PLAN_QUERY)
    result, cell = one_feature(CELL_QUERY)
    if result["spatialReference"]["wkid"] != 2039:
        raise ValueError("Cell is not projected in ITM")
    ring, = cell["geometry"]["rings"]
    digest = hashlib.sha256(download(REGULATIONS)).hexdigest()
    if digest != PDF_HASH:
        raise ValueError("Regulations changed; manually recheck the rights, datum and footnotes")
    evidence = {"checked": datetime.now(timezone.utc).date().isoformat(), "registry": row,
                "address": address["attributes"], "plan": plan["attributes"], "cell": cell["attributes"],
                "ring_itm": [[round(e, 3), round(n, 3)] for e, n in ring],
                "rights": {"sha256": digest, "print": 20, "page": 12, "table": 5, "cell": "760",
                           "area_m2": 3055, "height_m_above_designated_entrance": 35,
                           "floors_above_designated_entrance": 10, "partial_top_floor": True}}
    from approved_nearby import check_evidence
    check_evidence(evidence)
    CACHE.write_text(json.dumps(evidence, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf8")


if __name__ == "__main__":
    refresh()
