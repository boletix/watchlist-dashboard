"""Señales de la web corregidas el 24-dic-2026: margen de FCF a la baja y rentabilidad por dividendo."""
import pandas as pd
import pytest

from src.analytics import detect_moat_erosion
from src.shareholder import _dividend_yield
from src.updates import _fecha


def _historial(margenes, ev_fcf):
    return {"companies": {"X": {"history": [
        {"date": f"{2021 + i}-12-31", "ev_fcf": f, "ev_sales": f * m}
        for i, (m, f) in enumerate(zip(margenes, ev_fcf))]}}}


def _marca(margenes, ev_fcf=(20, 20, 20, 20, 20)):
    return detect_moat_erosion(_historial(margenes, ev_fcf), pd.DataFrame())["X"]["moat_erosion_flag"]


def test_margen_que_cae_marca():
    assert _marca([0.30, 0.27, 0.25, 0.21, 0.18])


def test_margen_que_sube_no_marca():
    assert not _marca([0.18, 0.21, 0.25, 0.27, 0.30])


def test_accion_mas_cara_con_margen_estable_no_marca():
    assert not _marca([0.25, 0.252, 0.249, 0.251, 0.25], ev_fcf=(15, 20, 26, 33, 41))


@pytest.mark.parametrize("dato,esperado", [(0.89, 0.0089), (2.02, 0.0202), (0, 0.0), (None, None), ("x", None), (300, None)])
def test_rentabilidad_por_dividendo_en_tanto_por_uno(dato, esperado):
    r = _dividend_yield(dato)
    assert r is None if esperado is None else r == pytest.approx(esperado)


@pytest.mark.parametrize("dato,esperado", [("46260", "2026-08-26"), (46260, "2026-08-26"), ("2026-12-24", "2026-12-24"),
                                            ("2026-04-26 00:00:00", "2026-04-26"), (None, None)])
def test_fecha_del_registro(dato, esperado):
    assert _fecha(dato) == esperado
