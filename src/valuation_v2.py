# -*- coding: utf-8 -*-
"""
valuation_v2.py — método de valoración oficial de la watchlist desde el 23-dic-2026 (decisión de Roger).

Dos métodos con los MISMOS flujos de los cinco años y la MISMA deuda; solo cambia lo que vale el negocio en 2031:
  - Monte Carlo de múltiplos (BV): el múltiplo de la fila (BH-BI) o el de los escenarios del modelo propio.
  - DCF (BW): el múltiplo que sale de los flujos posteriores a 2031, descontados a lo que pide el mercado.

Qué cambia frente al método anterior (src/valuation.py, que sigue intacto como respaldo):
  1. El Monte Carlo cuenta la caja de 2027-31, menos lo que se gasta en compras y en capex de crecimiento.
  2. El precio de compra es el valor esperado de los escenarios a la TIR exigida, no la media de sus TIR.
  3. El DCF resta lo que cuesta crecer (compras y capex), cuenta los intereses una sola vez, no alarga para siempre una
     recuperación y valora por flujos hasta el final a lo que se agota (Kistos, IPCO, Lundin).
  4. Del año 6 en adelante el DCF descuenta a la TIR exigida menos 3 puntos (mínimo 8%): la exigida es para los años que
     tienes la acción; al vender, el comprador no te paga tu margen de seguridad.

Los supuestos de cada empresa están en data/metodo_v2.json, con su fuente (documentos de la compañía; nunca yfinance).
Sin ficha en ese fichero, la empresa se valora con el método anterior y se marca.

Vuelta atrás: "oficial": "v1" en data/metodo_v2.json. Todo (web, sistema local, Excel) lee ese interruptor.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

try:
    from src import valuation as V1
except ImportError:  # cuando se carga suelto, sin el paquete
    import valuation as V1  # type: ignore

RUTA = Path(__file__).resolve().parents[1] / "data" / "metodo_v2.json"
ANIOS = 5
PESOS = (0.25, 0.50, 0.25)
_DATOS: dict | None = None


# ------------------------------------------------------------------ supuestos
def datos(refrescar: bool = False) -> dict:
    global _DATOS
    if _DATOS is None or refrescar:
        try:
            _DATOS = json.loads(RUTA.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            _DATOS = {"oficial": "v1", "parametros": {}, "empresas": {}}
    return _DATOS


def oficial() -> str:
    """Método que manda: "v2" (este) o "v1" (el anterior)."""
    return datos().get("oficial", "v1")


def ficha(ticker) -> dict | None:
    return (datos().get("empresas") or {}).get(str(ticker or "").strip())


def activo(ticker) -> bool:
    """True si a esta empresa se le aplica el método nuevo."""
    return oficial() == "v2" and ficha(ticker) is not None


def _p(clave, defecto):
    return (datos().get("parametros") or {}).get(clave, defecto)


def _num(x) -> float | None:
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(v) or math.isinf(v) else v


def tasa_mercado(h: float) -> float:
    """Lo que pedirá el mercado a partir de 2031: la TIR exigida menos el margen, con un suelo."""
    return max(_p("suelo_mercado", 0.08), round(h - _p("margen_mercado", 0.03), 4))


def anios_transicion(row, f: dict) -> int:
    """Años que tarda el crecimiento en bajar al de largo plazo: manda la durabilidad de la fila (rating 3)."""
    d = _num(row.get("r3_durability"))
    d = f.get("durabilidad") if d is None or d <= 0 else d
    for minimo, anios in _p("transicion", [[14, 10], [12, 7], [10, 5], [0, 3]]):
        if d is not None and d >= minimo:
            return int(anios)
    return 3


def interes_neto(row, f: dict) -> float:
    """Intereses netos de impuestos que ya lleva dentro el FCF (+ pagados por la deuda de la fila, − cobrados por su caja).
    Se devuelven al negocio porque la deuda se resta entera. 0 si el FCF de la fila es antes de intereses."""
    i = f.get("interes") or {}
    if i.get("pagado") is None and i.get("cobrado") is None:
        return 0.0
    deuda, caja = _num(row.get("total_debt")) or 0.0, _num(row.get("cash")) or 0.0
    pagado = min(max(i.get("pagado") or 0.0, 0.0), _p("tope_interes_deuda", 0.07) * deuda)
    moneda = str(row.get("fx_reporting") or row.get("currency") or "USD")
    cobrado = min(max(i.get("cobrado") or 0.0, 0.0), (_p("renta_caja", {}) or {}).get(moneda, 0.03) * caja)
    t = _num(i.get("impuestos"))
    return (pagado - cobrado) * (1 - (0.24 if t is None else min(max(t, 0.0), 0.35)))


# ------------------------------------------------------------------ escenarios
def _base(row, f: dict) -> float | None:
    """FCF de partida: el normalizado de la fila (o el reportado si la ficha lo pide)."""
    if f.get("base") == "reportado":
        r = _num(row.get("fcf_ltm_reported"))
        if r is not None:
            return r
    n = _num(row.get("fcf_ltm_normalized"))
    return n if n is not None else _num(row.get("fcf_ltm"))


def _partida(row, f: dict, base: float) -> float:
    """FCF desde el que arranca la caja de 2027-31. Suele ser el mismo de la base; en Zscaler y Cloudflare, el publicado
    (su normalizado suma de vuelta el capex de crecimiento, que sí sale de la caja)."""
    r = _num(row.get("fcf_ltm_reported")) if f.get("base_flujos") == "reportado" else None
    return base if r is None else r


def _senda(f0: float, f5: float) -> list[float]:
    if f0 > 0 and f5 > 0:
        g = (f5 / f0) ** (1 / ANIOS) - 1
        return [f0 * (1 + g) ** k for k in range(1, ANIOS + 1)]
    return [f0 + (f5 - f0) * k / ANIOS for k in range(1, ANIOS + 1)]


def _fila(row):
    """BD, BF, BH, BI, acciones y caja neta de la fila; None si falta algo."""
    v = [_num(row.get(k)) for k in ("fcf_5y_min", "fcf_5y_max", "exit_mult_min", "exit_mult_max", "shares_out_m")]
    if any(x is None for x in v) or v[4] <= 0:
        return None
    return (*v, (_num(row.get("cash")) or 0.0) - (_num(row.get("total_debt")) or 0.0))


def _reinvierte(f: dict, i: int) -> float:
    """Parte del FCF que no llega al accionista: capex de crecimiento + compras sobre lo que queda."""
    gc, ma = (f.get("capex_crec") or [0, 0, 0])[i], (f.get("compras") or [0, 0, 0])[i]
    return min(gc + (1 - gc) * ma, 1.0)


def escenarios(row, factor: float = 1.0) -> list[dict]:
    """Los escenarios que usan los dos métodos. Importes en millones de la moneda de reporte; v5 por acción y en la de
    cotización. Los del modelo propio si lo hay; si no, los tres de la fila (BD / media geométrica / BF a 25/50/25)."""
    f = ficha(row.get("ticker"))
    if f is None:
        return []
    if f.get("modelo"):
        S = _escenarios_modelo(f["modelo"], factor)
    else:
        S = _escenarios_fila3(row, f, factor)
    for x in S:
        x["caja_mc"] = [0.0] * ANIOS if f.get("implicito") else x["caja"]
    return S


def _v5(f5, mult, dep, cn, n, factor):
    return (f5 * mult * factor / (1 + dep) ** ANIOS + cn * factor) / n


def _escenarios_modelo(m: dict, factor: float) -> list[dict]:
    orden = sorted(range(len(m["escenarios"])), key=lambda i: m["escenarios"][i]["fcf_multiplo"])
    S = []
    for i, e in enumerate(m["escenarios"]):
        fl, dep = e["fcf"], e.get("depreciacion") or 0.0
        rk = orden.index(i)
        s = fl[-1] / fl[-2] - 1 if fl[-1] > 0 and fl[-2] > 0 else 0.05 if fl[-1] > 0 else 0.0
        S.append({"nombre": e["nombre"], "w": e["peso"], "f": fl, "f5": fl[-1], "caja": e["caja"], "rep": e.get("reparte") or 0.0,
                  "v5": _v5(e["fcf_multiplo"], e["multiplo"], dep, e["caja_neta"], e["acciones"], factor), "dep": dep, "s": s,
                  "gi": 0 if rk == 0 else 2 if rk == len(orden) - 1 else 1, "ma": e.get("compras_2031") or 0.0, "gc": 0.0,
                  "dil": e.get("dilucion") or 1.0, "n": e["acciones"], "cn": e["caja_neta"]})
    return S


def _escenarios_fila3(row, f: dict, factor: float) -> list[dict]:
    fila = _fila(row)
    if fila is None:
        return []
    bd, bf, bh, bi, n, cn = fila
    t, dep = row.get("ticker"), V1.depreciacion(row.get("ticker"))
    c = math.sqrt(bd * bf) if bd > 0 and bf > 0 else (bd + bf) / 2
    lo, hi = min(bd, bf), max(bd, bf)
    m = bh + (bi - bh) * ((c - lo) / (hi - lo) if hi > lo else 0.5)
    f0 = _base(row, f)
    if f0 is None and not f.get("flujos"):
        return []
    ancla = f0 if f.get("base") == "reportado" else (V1.ancla_valida(row) or f0)
    S = []
    for i, (w, f5, mult) in enumerate(zip(PESOS, (bd, c, bf), (bh, m, bi))):
        if f.get("flujos"):                                    # hiperescaladores y International Petroleum: flujos de su modelo
            fl, q, ma, gc = list(f["flujos"][i]), 0.0, 0.0, 0.0
        else:
            fl, q = _senda(_partida(row, f, f0), f5), _reinvierte(f, i)
            ma, gc = (f.get("compras") or [0, 0, 0])[i], (f.get("capex_crec_2031") or [0, 0, 0])[i]
        s = (f5 / ancla) ** (1 / ANIOS) - 1 if f5 > 0 and ancla and ancla > 0 else 0.0
        if f.get("crecimiento_2031"):
            s = f["crecimiento_2031"][i]
        negocio = (f.get("negocio_2031") or [None] * 3)[i]     # valor del negocio en 2031 cuando no sale de un múltiplo (reservas)
        v5 = _v5(f5, mult, dep, cn, n, factor) if negocio is None else (negocio + cn) * factor / n
        S.append({"nombre": V1.NOMBRES[i].capitalize() if V1.NOMBRES[i] != "base" else "Central", "w": w, "f": fl, "f5": f5,
                  "caja": [x * (1 - q) if x > 0 else x for x in fl],
                  "rep": f.get("reparte_flujos") if f.get("flujos") else min((f.get("reparte") or 0.0) / max(1 - _reinvierte(f, i), 1e-9), 1.0),
                  "v5": v5, "dep": dep, "s": s, "gi": i, "ma": ma, "gc": gc, "dil": 1.0, "n": n, "cn": cn})
    return S


# ------------------------------------------------------------------ Monte Carlo de múltiplos
def valor_mc(x: dict, r: float, factor: float = 1.0) -> float:
    """Lo que vale hoy, a la tasa r, una acción en ese escenario: lo que reparte cada año + lo que guarda y la venta en 2031."""
    hoy = guarda = 0.0
    for k, d in enumerate(x["caja_mc"], start=1):
        fk = factor / (1 + x["dep"]) ** k
        rep = d * x["rep"] if d > 0 else 0.0
        hoy += rep * fk / x["n"] / (1 + r) ** k
        guarda += (d - rep) * fk / x["n"]
    return max(hoy + (x["v5"] + guarda) / x["dil"] / (1 + r) ** ANIOS, 0.0)


# ------------------------------------------------------------------ DCF
def multiplo_justificado(row, f: dict, x: dict, r: float, T: int) -> float:
    """Veces el FCF de 2031 que valen los flujos posteriores: el crecimiento baja de s a g en T años y sigue para siempre.
    Lo que se reinvierte baja con el crecimiento: las compras hasta cero y el capex de crecimiento en proporción."""
    t = row.get("ticker")
    g = V1.crecimiento_terminal(t)[x["gi"]]
    s = min(max(x["s"], V1.CAGR_MIN), V1.CAGR_MAX)
    if t in V1.AGOTABLES:
        s = min(s, g)
    if f.get("normaliza"):
        a, b = _p("rango_normaliza", [0.0, 0.05])
        s = min(max(s, a), b)
    if x["dep"]:
        s = (1 + s) / (1 + x["dep"]) - 1

    def q(gk):
        gc = x["gc"] * min(max(gk, 0) / s, 1.0) if s > 1e-6 else x["gc"]
        ma = x["ma"] * min(max((gk - g) / (s - g), 0), 1.0) if s > g + 1e-9 else 0.0
        return min(gc + (1 - gc) * ma, 1.0)
    fl, tot = 1.0, 0.0
    for k in range(1, T + 1):
        gk = s + (g - s) * k / T
        fl *= 1 + gk
        tot += fl * (1 - q(gk)) / (1 + r) ** k
    return tot + fl * (1 + g) * (1 - q(g)) / (r - g) / (1 + r) ** T


def _valor_activos(row, a: dict, e: dict, r: float, factor: float) -> float:
    """Lo que se agota (y Neinor): flujos con su fecha a la tasa r y, en 2031, lo que queda ya valorado a la tasa del mercado.
    deuda_2031: los flujos van después de intereses y la deuda neta de la fila se resta en 2031 (International Petroleum)."""
    v = (e.get("caja_hoy") or 0.0) + sum(x / (1 + r) ** k for k, x in e["flujos"])
    if e.get("resto"):
        k, x = e["resto"]
        v += x / (1 + r) ** k
    if a.get("deuda_2031"):
        v += ((_num(row.get("cash")) or 0.0) - (_num(row.get("total_debt")) or 0.0)) / (1 + r) ** ANIOS
    if a.get("por_accion"):                                    # flujos ya por acción y en la moneda del precio
        return max(v, 0.0)
    return max(v, 0.0) * factor / (_num(row.get("shares_out_m")) or a["acciones"])


def valores_dcf(row, r: float, h: float, factor: float = 1.0, S: list | None = None, rm: float | None = None,
                T: int | None = None) -> list[tuple[str, float, float]]:
    """(nombre, peso, valor por acción) de cada escenario, con los cinco años a la tasa r y lo posterior a la del mercado."""
    f = ficha(row.get("ticker"))
    if f is None:
        return []
    if f.get("activos"):
        a = f["activos"]
        return [(e["nombre"], e["peso"], _valor_activos(row, a, e, r, factor)) for e in a["escenarios"]]
    S = escenarios(row, factor) if S is None else S
    rm, T = rm or tasa_mercado(h), T or anios_transicion(row, f)
    inte, resta, out = interes_neto(row, f), 1 - (f.get("minoritarios") or 0.0), []
    for x in S:
        negocio = x["f5"] * multiplo_justificado(row, f, x, rm, T) / (1 + x["dep"]) ** ANIOS if x["f5"] > 0 else 0.0
        v = sum(d / (1 + x["dep"]) ** k / (1 + r) ** k for k, d in enumerate(x["caja"], start=1))
        v += (negocio + inte / rm + x["cn"]) / (1 + r) ** ANIOS
        out.append((x["nombre"], x["w"], max(v * factor / x["n"] / x["dil"], 0.0) * resta))
    return out


# ------------------------------------------------------------------ precios de compra y TIR
def _biseca(fn, lo: float, hi: float, n: int = 60) -> float:
    for _ in range(n):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if fn(m) > 0 else (lo, m)
    return (lo + hi) / 2


def tir_de(fn, precio: float | None, lo: float = -0.95, hi: float = 5.0) -> float | None:
    """La tasa a la que fn(tasa) = precio (fn decrece con la tasa). −99% si no vale nada ni sin descontar."""
    if precio is None or precio <= 0:
        return None
    if fn(-0.5) <= precio * 1e-6:
        return -0.99
    return _biseca(lambda r: fn(r) - precio, lo, hi)


def precios(row, h: float, factor: float = 1.0) -> dict | None:
    """Precios de compra a la TIR exigida h: MC (BV), DCF (BW) y los extremos del DCF (BX, BY)."""
    S = escenarios(row, factor)
    if not S:
        return None
    d = valores_dcf(row, h, h, factor, S)
    return {"mc": sum(x["w"] * valor_mc(x, h, factor) for x in S), "dcf": sum(w * v for _, w, v in d),
            "dcf_bajista": min(v for _, _, v in d), "dcf_alcista": max(v for _, _, v in d),
            "escenarios_mc": [{"nombre": x["nombre"], "peso": x["w"], "valor": valor_mc(x, h, factor), "valor_2031": x["v5"],
                               "caja_2027_31": sum(c * factor / (1 + x["dep"]) ** k for k, c in enumerate(x["caja_mc"], 1)) / x["n"]} for x in S],
            "escenarios_dcf": [{"nombre": n, "peso": w, "valor": v} for n, w, v in d]}


def tir_mc(row, precio, factor: float = 1.0, S: list | None = None) -> float | None:
    """TIR del valor esperado del Monte Carlo a un precio."""
    S = escenarios(row, factor) if S is None else S
    return tir_de(lambda r: sum(x["w"] * valor_mc(x, r, factor) for x in S), _num(precio)) if S else None


def tir_dcf(row, precio, h: float, factor: float = 1.0, S: list | None = None, con_limite: bool = False):
    """TIR del DCF a un precio: los cinco años a esa tasa; lo posterior a 2031, siempre a la del mercado. Con con_limite
    devuelve (tasa, límite): "suelo" cuando un activo que se agota no llega al precio ni sin descontar (la TIR es negativa)."""
    S = escenarios(row, factor) if S is None else S
    res = lambda r, lim=None: (r, lim) if con_limite else r  # noqa: E731
    p, f = _num(precio), ficha(row.get("ticker"))
    if not S or not p or p <= 0 or f is None:
        return res(None)
    fn = lambda r: sum(w * v for _, w, v in valores_dcf(row, r, h, factor, S))  # noqa: E731
    if any(x < 0 for e in (f.get("activos") or {}).get("escenarios", []) for _, x in e["flujos"]):
        if fn(0.0) < p:                                        # con años de caja negativa el valor no baja siempre con la tasa
            return res(0.0, "suelo")
        return res(_biseca(lambda r: fn(r) - p, 0.0, 5.0))
    return res(tir_de(fn, p))


# ------------------------------------------------------------------ peor y mejor de la fila (BL, BM y regla de tramos)
def _interpola(xs: list[float], ys: list[list[float]], x: float) -> list[float]:
    """Interpola listas por tramos; fuera del rango, el extremo."""
    o = sorted(range(len(xs)), key=lambda i: xs[i])
    if x <= xs[o[0]]:
        return ys[o[0]]
    for a, b in zip(o, o[1:]):
        if x <= xs[b]:
            q = (x - xs[a]) / (xs[b] - xs[a]) if xs[b] > xs[a] else 0.0
            return [u + (v - u) * q for u, v in zip(ys[a], ys[b])]
    return ys[o[-1]]


def escenario_extremo(row, lado: str, factor: float = 1.0) -> dict | None:
    """El peor ("min": BD × BH) o el mejor ("max": BF × BI) de la fila, con la caja de 2027-31 que le toca. Con modelo
    propio, la caja sale de sus escenarios, interpolada por el FCF de 2031."""
    f, fila = ficha(row.get("ticker")), _fila(row)
    if f is None or fila is None:
        return None
    if not f.get("modelo"):
        S = escenarios(row, factor)
        return dict(S[0 if lado == "min" else 2]) if S else None
    bd, bf, bh, bi, n, cn = fila
    f5, mult = (bd, bh) if lado == "min" else (bf, bi)
    S, dep = escenarios(row, factor), V1.depreciacion(row.get("ticker"))
    xs = [e["fcf_multiplo"] for e in f["modelo"]["escenarios"]]
    caja = _interpola(xs, [[c / x["n"] for c in x["caja_mc"]] for x in S], f5)
    dil, rep, d = _interpola(xs, [[x["dil"], x["rep"], x["dep"]] for x in S], f5)
    return {"nombre": "Peor" if lado == "min" else "Mejor", "caja_mc": [c * n for c in caja], "rep": rep, "dil": dil, "dep": d if d else dep,
            "n": n, "cn": cn, "v5": _v5(f5, mult, dep, cn, n, factor)}


def tir_extremos(row, precio, factor: float = 1.0) -> tuple[float | None, float | None]:
    """TIR peor y mejor de la fila a un precio, con la caja de 2027-31 dentro."""
    out = []
    for lado in ("min", "max"):
        x = escenario_extremo(row, lado, factor)
        out.append(None if x is None else tir_de(lambda r, x=x: valor_mc(x, r, factor), _num(precio)))
    return out[0], out[1]


def precio_a_tir(row, lado: str, tir: float, factor: float = 1.0) -> float | None:
    """Precio al que el peor (o el mejor) escenario de la fila da esa TIR. Lo usa la regla de tramos del radar."""
    x = escenario_extremo(row, lado, factor)
    return None if x is None else valor_mc(x, tir, factor)


def caja_anual_equivalente(row, lado: str, precio, factor: float = 1.0) -> float | None:
    """Caja por acción y año (igual los cinco años) que, junto al valor de 2031 de la fila (BJ o BK), da la misma TIR que
    los flujos completos. Es lo que se escribe en CE y CF para que BL y BM sean fórmulas vivas: =RATE(5; caja; −precio; BJ)."""
    p, x, fila = _num(precio), escenario_extremo(row, lado, factor), _fila(row)
    if not p or p <= 0 or x is None or fila is None:
        return None
    r = tir_de(lambda k: valor_mc(x, k, factor), p)
    if r is None or r <= -0.94:
        return 0.0
    bd, bf, bh, bi, n, cn = fila
    fve = _v5(bd, bh, V1.depreciacion(row.get("ticker")), cn, n, factor) if lado == "min" else _v5(bf, bi, V1.depreciacion(row.get("ticker")), cn, n, factor)
    anualidad = sum((1 + r) ** -k for k in range(1, ANIOS + 1))
    return (p - fve / (1 + r) ** ANIOS) / anualidad
