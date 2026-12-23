"""
Build v2.0: orquesta ETL + enrichment + analytics (incl. v2.0) + escribe JSON.

Output:
- docs/data/watchlist.json       (consumido por el frontend)
- data/processed/watchlist.json  (copia para inspeccion / git diff)
- docs/data/process_backtest.json
- docs/data/correlations.json
- docs/data/shareholder.json

Tambien guarda un snapshot completo (no solo tickers) en data/snapshots/.
"""
from __future__ import annotations

import argparse
import json
import logging
import shutil
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from src.analytics import (
    build_fx_map, build_usd_map, category_stats, compute_deltas, currency_mismatches,
    enrich as enrich_analytics,
    headline_kpis, inject_history_derived,
)
from src.enrich import apply_quotes, fetch_currencies, fetch_quotes
from src.etl import load_watchlist, validate
from src import valuation_v2

log = logging.getLogger(__name__)


def _to_iso_date(v):
    """dd/mm/yyyy (texto del Excel), ISO, o datetime -> 'YYYY-MM-DD'; None si no se puede."""
    if v is None:
        return None
    try:
        if hasattr(v, "date"):
            return v.date().isoformat() if hasattr(v.date, "__call__") else v.isoformat()
    except Exception:
        pass
    sv = str(v).strip()
    if not sv or sv.lower() in ("nan", "nat", "none"):
        return None
    for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(sv, fmt).date().isoformat()
        except ValueError:
            continue
    return None


def _earnings_from_excel(df, fallback):
    """Mapa ticker -> fechas, desde las columnas del Excel; `fallback` rellena huecos."""
    out = {}
    for _, row in df.iterrows():
        t = str(row.get("ticker", "")).strip()
        if not t:
            continue
        old = fallback.get(t, {})
        last = _to_iso_date(row.get("earnings_last_date")) or old.get("earnings_last_date")
        nxt = _to_iso_date(row.get("earnings_next_date")) or old.get("earnings_next_date")
        upd = _to_iso_date(row.get("earnings_updated_at")) or old.get("earnings_updated_at")
        out[t] = {
            "earnings_last_date": last,
            "earnings_next_date": nxt,
            "earnings_updated_at": upd,
            "earnings_next_estimated": bool(old.get("earnings_next_estimated", False)),
        }
    return out


def _to_jsonable(value):
    if value is None:
        return None
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        if np.isnan(value):
            return None
        return float(value)
    if isinstance(value, (np.bool_,)):
        return bool(value)
    if isinstance(value, pd.Timestamp):
        return value.isoformat()
    try:
        if not isinstance(value, (list, dict)) and pd.isna(value):
            return None
    except Exception:
        pass
    return value


def df_to_records(df: pd.DataFrame) -> list:
    records = []
    for _, row in df.iterrows():
        rec = {}
        for col, val in row.items():
            try:
                rec[col] = _to_jsonable(val)
            except (TypeError, ValueError):
                rec[col] = str(val) if val is not None else None
        records.append(rec)
    return records


def load_previous_snapshot(snapshots_dir: Path):
    if not snapshots_dir.exists():
        return None
    snaps = sorted(snapshots_dir.glob("*_watchlist.json"))
    if not snaps:
        return None
    latest = snaps[-1]
    log.info("Snapshot previo: %s", latest.name)
    try:
        with open(latest) as f:
            data = json.load(f)
        return pd.DataFrame(data.get("companies", []))
    except Exception as e:
        log.warning("No se pudo leer snapshot previo: %s", e)
        return None


def build(
    xlsx_path="data/raw/watchlist_ratings.xlsx",
    output_dir="docs/data",
    processed_dir="data/processed",
    snapshots_dir="data/snapshots",
    skip_enrichment=False,
    skip_backtest=False,
    skip_history=False,
    skip_alerts=False,
    skip_ir=False,
    ir_days_back=10,
    notify_ir=True,
    skip_correlations=False,
    skip_shareholder=False,
    skip_snapshot=False,
) -> dict:
    xlsx_path = Path(xlsx_path)
    output_dir = Path(output_dir)
    processed_dir = Path(processed_dir)
    snapshots_dir = Path(snapshots_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    processed_dir.mkdir(parents=True, exist_ok=True)

    # 1. ETL
    df = load_watchlist(xlsx_path)
    issues = validate(df)
    if issues:
        log.warning("Validacion con %d issues: %s", len(issues), issues)

    # 2. Enrichment
    enrich_stats = {"yfinance": 0, "stale": len(df), "skipped": 0}
    if not skip_enrichment:
        quotes = fetch_quotes(df["ticker"].tolist())
        currencies = fetch_currencies(df["ticker"].tolist())
        df = apply_quotes(df, quotes, currencies)
        enrich_stats = {
            "yfinance": int((df["price_source"] == "yfinance").sum()),
            "stale":    int((df["price_source"] == "stale").sum()),
            "skipped":  int((df["price_source"] == "skipped").sum()),
        }
    else:
        df["price_source"] = "manual"

    # 3. Analytics v2.0 (legacy + nuevas metricas)
    #    El mapa de divisas se resuelve antes para poder reportarlo en meta.
    fx_map = build_fx_map(df)
    usd_map = build_usd_map(df)
    df = enrich_analytics(df, fx_map=fx_map, usd_map=usd_map)
    fx_issues = currency_mismatches(df, fx_map)
    unresolved_fx = [r["ticker"] for r in fx_issues if not r["resolved"]]
    if unresolved_fx:
        log.warning("Sin conversion de divisa (TIR repriced = NaN): %s", unresolved_fx)

    # 4. Deltas vs snapshot previo
    prev_df = load_previous_snapshot(snapshots_dir)
    deltas = compute_deltas(df, prev_df)

    # 5. KPIs y stats
    kpis = headline_kpis(df)
    cat_stats = category_stats(df)

    # 6. Meta
    meta = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "n_companies": len(df),
        "source_file": xlsx_path.name,
        "validation_issues": issues,
        "enrichment_stats": enrich_stats,
        "version": "2.0",
        "currency_mismatches": fx_issues,
        "currency_unresolved": unresolved_fx,
        "valuation_method": valuation_v2.oficial(),
    }
    # 23-dic-2026: una fila nueva necesita su ficha en data/metodo_v2.json (sistema/config/metodo_v2_supuestos.json); sin
    # ella se valora con el método anterior. No rompe el build: queda avisado aquí y en el log.
    sin_ficha = [t for t in df["ticker"] if valuation_v2.ficha(t) is None]
    if sin_ficha:
        meta["valuation_method_missing"] = sin_ficha
        log.warning("Sin ficha del método de valoración nuevo (van con el anterior): %s", sin_ficha)

    # 7. Earnings dates
    # 12-sep-2026: hasta hoy el panel leia data/earnings.json, un fichero escrito a mano el
    # 26-ago que NUNCA se regeneraba: Descartes seguia con "proximos resultados 10-sep" dos
    # dias despues de publicar aunque el Excel ya decia 02/12. La fuente de la verdad son las
    # columnas BO/BP del Excel (texto dd/mm/yyyy); earnings.json pasa a ser un espejo que se
    # reescribe en cada build, y solo se usa como respaldo si la celda esta vacia.
    earnings_path = Path("data/earnings.json")
    earnings_old = {}
    if earnings_path.exists():
        with open(earnings_path, encoding="utf-8") as f:
            earnings_old = json.load(f).get("companies", {})
    earnings_map = _earnings_from_excel(df, earnings_old)
    with open(earnings_path, "w", encoding="utf-8") as f:
        json.dump({
            "description": "Earnings dates por ticker. Fuente: columnas BO/BP de "
                           "watchlist_ratings.xlsx. Se regenera en cada build.",
            "fields": "earnings_last_date (ISO), earnings_next_date (ISO), "
                      "earnings_updated_at (ISO), earnings_next_estimated (bool)",
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "companies": earnings_map,
        }, f, ensure_ascii=False, indent=1)

    companies_records = df_to_records(df)
    for rec in companies_records:
        ticker = rec.get("ticker", "")
        ed = earnings_map.get(ticker, {})
        rec["earnings_last_date"]  = ed.get("earnings_last_date")
        rec["earnings_next_date"]  = ed.get("earnings_next_date")
        rec["earnings_updated_at"] = ed.get("earnings_updated_at")
        rec["earnings_next_estimated"] = bool(ed.get("earnings_next_estimated", False))

    # 7b. Updates feed (hoja "Updates Log" del Excel -> updates.json)
    try:
        from src.updates import build_updates
        meta["updates"] = build_updates(xlsx_path, output_path=output_dir / "updates.json")
    except Exception as e:
        log.error("Updates feed fallo: %s", e)
        meta["updates_error"] = str(e)

    # 8. Backtest
    if not skip_backtest:
        try:
            from src.backtest import build_backtest
            meta["backtest"] = build_backtest(df, output_path=output_dir / "backtest.json")
        except Exception as e:
            log.error("Backtest fallo: %s", e)
            meta["backtest_error"] = str(e)

    # 9. History (Q3) + inject z-score + moat erosion
    history_payload = None
    if not skip_history:
        try:
            from src.history import build_history
            meta["history"] = build_history(df, output_path=output_dir / "history.json")
            # Re-leer history.json e inyectar metricas v2.0 derivadas
            history_path = output_dir / "history.json"
            if history_path.exists():
                with open(history_path) as fh:
                    history_payload = json.load(fh)
                df = inject_history_derived(df, history_payload)
                # Refresh records con los campos nuevos inyectados
                companies_records = df_to_records(df)
                for rec in companies_records:
                    ticker = rec.get("ticker", "")
                    ed = earnings_map.get(ticker, {})
                    rec["earnings_last_date"]  = ed.get("earnings_last_date")
                    rec["earnings_next_date"]  = ed.get("earnings_next_date")
                    rec["earnings_updated_at"] = ed.get("earnings_updated_at")
                    rec["earnings_next_estimated"] = bool(ed.get("earnings_next_estimated", False))
        except Exception as e:
            log.error("History fallo: %s", e)
            meta["history_error"] = str(e)
    else:
        # Si no se reconstruye history, intentar leer el existente
        history_path = output_dir / "history.json"
        if history_path.exists():
            try:
                with open(history_path) as fh:
                    history_payload = json.load(fh)
                df = inject_history_derived(df, history_payload)
                companies_records = df_to_records(df)
                for rec in companies_records:
                    ticker = rec.get("ticker", "")
                    ed = earnings_map.get(ticker, {})
                    rec["earnings_last_date"]  = ed.get("earnings_last_date")
                    rec["earnings_next_date"]  = ed.get("earnings_next_date")
                    rec["earnings_updated_at"] = ed.get("earnings_updated_at")
                    rec["earnings_next_estimated"] = bool(ed.get("earnings_next_estimated", False))
            except Exception as e:
                log.warning("No se pudo leer history existente: %s", e)

    # 10. Shareholder return
    if not skip_shareholder:
        try:
            from src.shareholder import build_shareholder
            meta["shareholder"] = build_shareholder(df, output_path=output_dir / "shareholder.json")
            # Inyectar shareholder en companies
            sh_path = output_dir / "shareholder.json"
            if sh_path.exists():
                with open(sh_path) as fh:
                    sh = json.load(fh).get("companies", {})
                for rec in companies_records:
                    t = rec.get("ticker", "")
                    s = sh.get(t, {})
                    rec["buyback_yield_ttm"]     = s.get("buyback_yield_ttm")
                    rec["dividend_yield"]        = s.get("dividend_yield")
                    rec["sbc_dilution_pct"]      = s.get("sbc_dilution_pct")
                    rec["net_shareholder_return"] = s.get("net_shareholder_return")
        except Exception as e:
            log.error("Shareholder fallo: %s", e)
            meta["shareholder_error"] = str(e)
    else:
        # Si no se reconstruye shareholder, inyectar desde el JSON existente
        sh_path = output_dir / "shareholder.json"
        if sh_path.exists():
            try:
                with open(sh_path) as fh:
                    sh = json.load(fh).get("companies", {})
                for rec in companies_records:
                    t = rec.get("ticker", "")
                    s = sh.get(t, {})
                    rec["buyback_yield_ttm"]      = s.get("buyback_yield_ttm")
                    rec["dividend_yield"]         = s.get("dividend_yield")
                    rec["sbc_dilution_pct"]       = s.get("sbc_dilution_pct")
                    rec["net_shareholder_return"] = s.get("net_shareholder_return")
            except Exception as e:
                log.warning("No se pudo leer shareholder existente: %s", e)

    # 11. Correlations
    if not skip_correlations:
        try:
            from src.correlations import build_correlations
            meta["correlations"] = build_correlations(df, output_path=output_dir / "correlations.json")
        except Exception as e:
            log.error("Correlations fallo: %s", e)
            meta["correlations_error"] = str(e)

    # 12. Alerts
    if not skip_alerts:
        try:
            from src.alerts import detect_alerts, write_alerts_json, notify_email, notify_whatsapp
            alerts = detect_alerts(df, prev_df)
            write_alerts_json(alerts, output_path=output_dir / "alerts.json")
            meta["n_alerts"] = len(alerts)
            notify_email(alerts)
            notify_whatsapp(alerts)
        except Exception as e:
            log.error("Alerts fallo: %s", e)
            meta["alerts_error"] = str(e)

    # 13. Re-actualizar kpis y cat_stats con metricas v2.0 ya inyectadas
    kpis = headline_kpis(df)
    cat_stats = category_stats(df)

    # 14. Payload final
    payload = {
        "meta": meta,
        "kpis": kpis,
        "category_stats": cat_stats,
        "deltas": deltas,
        "companies": companies_records,
    }
    target_frontend = output_dir / "watchlist.json"
    target_processed = processed_dir / "watchlist.json"
    with open(target_frontend, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)
    shutil.copy(target_frontend, target_processed)
    log.info("watchlist.json -> %s (%d empresas)", target_frontend, len(df))

    # 14b. Vigilante de relacion con inversores: documentos nuevos, deriva de calendario
    #      y —lo mas util— cuentas del Excel que se han quedado atras.
    if not skip_ir:
        try:
            from src.ir_watch import run as ir_run, format_text as ir_format
            ir_payload = ir_run(days_back=ir_days_back)
            meta["ir"] = ir_payload["meta"]
            n_todo = len(ir_payload.get("todo_excel") or [])
            log.info("ir_watch: %d documentos, %d con cuentas desfasadas, %d tareas de Excel",
                     ir_payload["meta"]["n_documents"],
                     ir_payload["meta"].get("n_financial_drift", 0), n_todo)
            if notify_ir and n_todo:
                from src.alerts import notify_email
                subject, body = ir_format(ir_payload)
                notify_email([{"severity": "high", "ticker": t["ticker"],
                               "type": "ir_todo", "message": "%s: %s" % (
                                   t["ticker"], t["accion"]), "metrics": {}}
                              for t in ir_payload["todo_excel"]])
        except Exception as e:
            log.error("ir_watch fallo: %s", e)
            meta["ir_error"] = str(e)

    # 15. Snapshot semanal completo (no solo tickers)
    if not skip_snapshot:
        try:
            from src.snapshots import save_full_snapshot, build_process_backtest
            save_full_snapshot(df, snapshots_dir)
            meta["process_backtest"] = build_process_backtest(
                snapshots_dir, output_path=output_dir / "process_backtest.json")
        except Exception as e:
            log.error("Snapshot/Process backtest fallo: %s", e)
            meta["snapshot_error"] = str(e)

    log.info("Build v2.0 completo - empresas: %d, alerts: %d, docs RI: %d",
             len(df), meta.get("n_alerts", 0),
             (meta.get("ir") or {}).get("n_documents", 0))
    return meta


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    p = argparse.ArgumentParser(description="Build watchlist dashboard v2.0")
    p.add_argument("--xlsx", default="data/raw/watchlist_ratings.xlsx")
    p.add_argument("--out", default="docs/data")
    p.add_argument("--skip-enrichment", action="store_true")
    p.add_argument("--skip-backtest", action="store_true")
    p.add_argument("--skip-history", action="store_true")
    p.add_argument("--skip-alerts", action="store_true")
    p.add_argument("--skip-ir", action="store_true",
                   help="no ejecutar el vigilante de relacion con inversores")
    p.add_argument("--ir-days-back", type=int, default=10)
    p.add_argument("--skip-correlations", action="store_true")
    p.add_argument("--skip-shareholder", action="store_true")
    p.add_argument("--skip-snapshot", action="store_true")
    p.add_argument("--quick", action="store_true",
                   help="solo watchlist principal (skip backtest, history, alerts, corr, sh)")
    args = p.parse_args()
    if args.quick:
        args.skip_backtest = True
        args.skip_history = True
        args.skip_alerts = True
        args.skip_ir = True
        args.skip_correlations = True
        args.skip_shareholder = True
        args.skip_snapshot = True
    build(
        xlsx_path=args.xlsx, output_dir=args.out,
        skip_enrichment=args.skip_enrichment,
        skip_backtest=args.skip_backtest,
        skip_history=args.skip_history,
        skip_alerts=args.skip_alerts,
        skip_ir=args.skip_ir,
        ir_days_back=args.ir_days_back,
        skip_correlations=args.skip_correlations,
        skip_shareholder=args.skip_shareholder,
        skip_snapshot=args.skip_snapshot,
    )


if __name__ == "__main__":
    main()
