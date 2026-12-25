"""Tests del ETL."""
from pathlib import Path

import pandas as pd
import pytest

from src.etl import (
    W_CALIDAD_ANTIGUA,
    W_CALIDAD_NUEVA,
    W_RATING_1,
    W_RATING_2,
    W_RATING_3,
    expected_composite,
    load_watchlist,
    validate,
)

FIXTURE = Path("data/raw/watchlist_ratings.xlsx")


@pytest.fixture(scope="module")
def df() -> pd.DataFrame:
    if not FIXTURE.exists():
        pytest.skip(f"Fixture no disponible: {FIXTURE}")
    return load_watchlist(FIXTURE)


def test_shape(df):
    """El ETL debe cargar ≥ 50 empresas sin fila vacía trailing."""
    assert len(df) >= 50
    assert df["ticker"].notna().all()
    assert (df["ticker"].str.len() > 0).all()


def test_canonical_columns(df):
    """Columnas clave con nombres snake_case canónicos."""
    expected = [
        "ticker", "name", "category", "style",
        "price", "market_cap_m",
        "rating_1", "rating_2", "rating_3", "rating_composite",
        "roic", "ev_fcf", "ev_ebitda",
        "irr_worst", "irr_best",
    ]
    missing = [c for c in expected if c not in df.columns]
    assert not missing, f"Columnas faltantes: {missing}"


def test_ticker_uniqueness(df):
    dupes = df["ticker"][df["ticker"].duplicated()].tolist()
    assert not dupes, f"Tickers duplicados: {dupes}"


def test_ratings_in_range(df):
    """Ratings dentro de tolerancia amplia (-2, 11) permitiendo outliers Excel."""
    for col in ["rating_1", "rating_2", "rating_3", "rating_composite"]:
        extreme = df[(df[col] < -2) | (df[col] > 11)]
        assert len(extreme) <= 1, (
            f"{col} con >1 outlier extremo: {extreme['ticker'].tolist()}"
        )


def test_composite_equals_its_formula(df):
    """Integridad: composite = 20/40/40 de R1-R3 y, donde hay calidad nueva, 80% nueva + 20% esa media (tolerancia 0.05).

    Los pesos se importan de src.etl para que test y validación no puedan
    divergir: hasta el 20-ago-2026 era media simple y el cambio a 20/40/40
    se aplicó en etl.py sin tocar este test, lo que rompió el build.
    """
    delta = (df["rating_composite"] - expected_composite(df)).abs()
    bad = df[delta > 0.05]
    assert bad.empty, f"Composite ≠ su fórmula en: {bad[['ticker']].to_dict('records')}"


def test_expected_composite_with_and_without_new_quality():
    """Fair Isaac (con calidad nueva) mezcla 80/20; una empresa sin ella conserva la nota de antes."""
    d = pd.DataFrame({"rating_1": [7.0, 7.0], "rating_2": [7.0, 7.0], "rating_3": [7.0, 7.0], "quality_v3": [5.0, None]})
    assert expected_composite(d).round(6).tolist() == [5.4, 7.0]


def test_new_quality_is_complete(df):
    """Donde hay calidad nueva están también el caballo, el jinete, el foso y qué mirar."""
    q = df[df["quality_v3"].notna()]
    if q.empty:
        pytest.skip("Ninguna empresa con calidad nueva")
    assert q["quality_v3"].between(0, 10).all()
    assert q[["quality_business", "quality_management", "moat_trend", "next_earnings_watch"]].notna().all().all()
    assert q["moat_trend"].isin(["se ensancha", "aguanta", "se erosiona"]).all()


def test_rating_weights_sum_to_one():
    """Los pesos del compuesto tienen que sumar 1 o el rating se descalibra."""
    assert abs(W_RATING_1 + W_RATING_2 + W_RATING_3 - 1.0) < 1e-9
    assert abs(W_CALIDAD_NUEVA + W_CALIDAD_ANTIGUA - 1.0) < 1e-9


def test_percentages_are_decimals(df):
    """ROIC e IRR deben estar en decimal, no en porcentaje."""
    # ROIC razonable: -50% a +200% en decimal → -0.5 a 2.0
    roic_valid = df["roic"].dropna()
    assert roic_valid.abs().max() < 5, "ROIC parece estar en % en lugar de decimal"
    # IRR best razonable: hasta 100% = 1.0
    irr_valid = df["irr_best"].dropna()
    assert irr_valid.abs().max() < 5, "IRR parece estar en % en lugar de decimal"


def test_validate_reports_issues_or_clean(df):
    """validate() devuelve lista (posiblemente vacía). No lanza excepción."""
    issues = validate(df)
    assert isinstance(issues, list)
