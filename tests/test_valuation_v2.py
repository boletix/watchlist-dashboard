"""Tests del método de valoración del 23-dic-2026 (src/valuation_v2.py) y de cómo lo usan la web y las alertas."""
import json
import math
from pathlib import Path

import pandas as pd
import pytest

from src import valuation as V1
from src import valuation_v2 as V2
from src.alerts import _has_good_asymmetry, detect_alerts
from src.analytics import _buy_prices, _kelly_fractional, _reprice_valuation

FILA = {"ticker": "TEST", "price": 100.0, "currency": "USD", "price_currency": "USD", "fx_reporting": "USD",
        "fcf_ltm": 100.0, "fcf_ltm_normalized": 100.0, "fcf_ltm_reported": 95.0, "fcf_5y_min": 110.0, "fcf_5y_max": 200.0,
        "exit_mult_min": 12.0, "exit_mult_max": 20.0, "shares_out_m": 10.0, "cash": 50.0, "total_debt": 150.0,
        "r3_durability": 12.0, "tir_required": 0.12}
FICHA = {"tipo": "Ligera", "compras": [0.1, 0.1, 0.1], "capex_crec": [0, 0, 0], "capex_crec_2031": [0, 0, 0], "reparte": 0.6,
         "interes": {"pagado": 6.0, "cobrado": 1.0, "impuestos": 0.25}, "durabilidad": 12}


@pytest.fixture
def con_ficha(monkeypatch):
    """Pone una ficha a la empresa de prueba. Devuelve una función para cambiarla."""
    def poner(oficial="v2", **cambios):
        f = {k: v for k, v in dict(FICHA, **cambios).items() if v is not None}
        monkeypatch.setattr(V2, "_DATOS", {"oficial": oficial, "parametros": {}, "empresas": {"TEST": f}})
        return f
    poner()
    return poner


def test_al_precio_de_compra_la_tir_es_la_exigida(con_ficha):
    p = V2.precios(FILA, 0.12)
    assert V2.tir_mc(FILA, p["mc"]) == pytest.approx(0.12, abs=1e-6)
    assert V2.tir_dcf(FILA, p["dcf"], 0.12) == pytest.approx(0.12, abs=1e-6)
    assert p["dcf_bajista"] < p["dcf"] < p["dcf_alcista"]


def test_sin_caja_intermedia_los_extremos_son_los_del_metodo_anterior(con_ficha):
    con_ficha(implicito=True)
    antes = [(110 * 12 - 100) / 10, (200 * 20 - 100) / 10]
    for tir, fve in zip(V2.tir_extremos(FILA, 100.0), antes):
        assert tir == pytest.approx((fve / 100.0) ** 0.2 - 1, abs=1e-6)


def test_la_caja_de_los_cinco_anos_sube_la_tir_y_lo_que_se_gasta_en_comprar_la_baja(con_ficha):
    con_ficha(implicito=True)
    sin = V2.precios(FILA, 0.12)["mc"]
    con_ficha(compras=[0, 0, 0])
    toda = V2.precios(FILA, 0.12)["mc"]
    con_ficha(compras=[0.5, 0.5, 0.5])
    media = V2.precios(FILA, 0.12)["mc"]
    assert sin < media < toda


def test_los_intereses_se_cuentan_una_vez(con_ficha):
    # el FCF ya lleva restados 6 de intereses y sumados 1: el negocio vale (6 − 1) después de impuestos, a perpetuidad, más
    con_ficha(interes=None)
    sin = V2.precios(FILA, 0.12)["dcf"]
    con_ficha()
    rm = V2.tasa_mercado(0.12)
    extra = 5 * 0.75 / rm / 1.12 ** 5 / 10
    assert V2.precios(FILA, 0.12)["dcf"] - sin == pytest.approx(extra, rel=1e-6)


def test_la_tasa_del_mercado_tiene_suelo_y_la_transicion_sigue_a_la_durabilidad(con_ficha):
    assert V2.tasa_mercado(0.12) == pytest.approx(0.09)
    assert V2.tasa_mercado(0.095) == pytest.approx(0.08)
    assert [V2.anios_transicion(dict(FILA, r3_durability=d), FICHA) for d in (15, 12, 10, 4)] == [10, 7, 5, 3]


def test_un_activo_que_se_agota_no_se_alarga_para_siempre(con_ficha):
    con_ficha(activos={"escenarios": [{"nombre": "único", "peso": 1.0, "flujos": [[1, 100.0], [2, 50.0]]}]})
    p = V2.precios(FILA, 0.10)
    assert p["dcf"] == pytest.approx((100 / 1.1 + 50 / 1.21) / 10)


def test_la_caja_equivalente_del_excel_da_la_misma_tir(con_ficha):
    """CE y CF: con =RATE(5; caja; −precio; FVE) el Excel tiene que dar la TIR peor y la mejor del método."""
    for lado, tir, fve in zip(("min", "max"), V2.tir_extremos(FILA, 100.0), ((110 * 12 - 100) / 10, (200 * 20 - 100) / 10)):
        caja = V2.caja_anual_equivalente(FILA, lado, 100.0)
        hoy = sum(caja / (1 + tir) ** k for k in range(1, 6)) + fve / (1 + tir) ** 5
        assert hoy == pytest.approx(100.0, rel=1e-6)


def test_la_web_usa_el_metodo_nuevo_y_el_interruptor_devuelve_el_anterior(con_ficha):
    r = dict(FILA, buy_price_mc=90.0, buy_price_dcf=80.0)
    n = _reprice_valuation(r, {})
    assert n["valuation_method"] == "v2"
    assert _buy_prices(r, {})["irr_dcf_today"] == pytest.approx(V2.tir_dcf(FILA, 100.0, 0.12))
    con_ficha(oficial="v1")
    a = _reprice_valuation(r, {})
    assert a["valuation_method"] == "v1" and a["fve_min_repriced"] == n["fve_min_repriced"]
    assert a["irr_worst_repriced"] < n["irr_worst_repriced"] and a["irr_best_repriced"] < n["irr_best_repriced"]
    assert _buy_prices(r, {})["irr_mc_today"] == pytest.approx(V1.tir_desde_precio_compra(90.0, 100.0, 0.12))


def test_una_empresa_sin_ficha_sigue_con_el_metodo_anterior(con_ficha):
    r = _reprice_valuation(dict(FILA, ticker="OTRA"), {})
    assert r["valuation_method"] == "v1" and math.isfinite(r["irr_best_repriced"])


def _foto(peor, mejor, metodo=None, sin_caja=None, precio=100.0):
    """Foto de una empresa. sin_caja = (peor, mejor) con el método anterior, que sale de los valores de 2031 por múltiplos."""
    a, b = sin_caja or (peor, mejor)
    r = {"ticker": "TEST", "rating_composite": 7.0, "ev_fcf": 30.0, "price": precio, "irr_worst": peor, "irr_best": mejor,
         "fve_min_repriced": precio * (1 + a) ** 5, "fve_max_repriced": precio * (1 + b) ** 5}
    return dict(r, valuation_method=metodo) if metodo else r


def _alertas(ahora, antes):
    return {a["type"]: a for a in detect_alerts(pd.DataFrame([ahora]), pd.DataFrame([antes]))}


def test_el_cambio_de_metodo_no_dispara_alertas():
    antes = _foto(-0.06, 0.24)                                        # sin método: es una foto anterior al cambio
    ahora = _foto(0.03, 0.34, "v2", sin_caja=(-0.06, 0.24))           # el mismo negocio y el mismo precio; reparte mucha caja
    assert _has_good_asymmetry(ahora) and not _has_good_asymmetry(ahora, antes)
    assert _alertas(ahora, antes) == {}
    assert _alertas(antes, ahora) == {}                               # y tampoco al volver al método de respaldo


def test_si_la_empresa_mejora_la_alerta_sale_con_cifras_comparables():
    antes = _foto(-0.06, 0.24)
    a = _alertas(_foto(0.05, 0.36, "v2", sin_caja=(-0.04, 0.26)), antes)
    assert set(a) == {"asymmetry_improved", "best_irr_crossed_25"}
    assert a["best_irr_crossed_25"]["metrics"]["from"] == pytest.approx(0.24)
    assert a["best_irr_crossed_25"]["metrics"]["to"] == pytest.approx(0.26)


def test_con_dos_fotos_del_metodo_nuevo_mandan_sus_umbrales():
    antes = _foto(-0.02, 0.27, "v2")
    assert _alertas(_foto(-0.015, 0.275, "v2"), antes) == {}
    assert set(_alertas(_foto(0.0, 0.29, "v2"), antes)) == {"asymmetry_improved", "best_irr_crossed_25"}


def test_un_peor_caso_mejor_nunca_baja_el_peso_sugerido():
    k = [_kelly_fractional({"irr_best_repriced": 0.30, "irr_worst_repriced": w}) for w in (-0.10, -0.05, -0.01, 0.0, 0.05, 0.10)]
    assert k == sorted(k) and k[-1] == k[-2] == k[2]


def test_el_fichero_de_supuestos_esta_completo():
    d = json.loads((Path(V2.RUTA)).read_text(encoding="utf-8"))
    assert d["oficial"] in ("v1", "v2")
    for t, f in d["empresas"].items():
        assert f.get("tipo"), t
        for k in ("compras", "capex_crec"):
            assert all(0 <= x <= 1 for x in f.get(k) or [0]), (t, k)
        if f.get("modelo"):
            assert sum(e["peso"] for e in f["modelo"]["escenarios"]) == pytest.approx(1.0, abs=0.01), t
        if f.get("activos"):
            assert sum(e["peso"] for e in f["activos"]["escenarios"]) == pytest.approx(1.0, abs=0.01), t
