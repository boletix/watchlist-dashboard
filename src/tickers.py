"""
Mapeo centralizado de tickers Excel → símbolo yfinance.

Se importa desde enrich.py, backtest.py y history.py para mantener consistencia.

Cuando descubras un ticker nuevo que yfinance no reconoce con el mismo símbolo
del Excel, añade aquí el override. La verificación rápida es:
    python -c "import yfinance as yf; print(yf.Ticker('SYMBOL.SUFFIX').history(period='5d'))"
"""
from __future__ import annotations

# Mapeo Excel ticker → yfinance symbol
# Incluye todos los overrides necesarios para los 68 tickers actuales.
TICKER_YF_OVERRIDE: dict[str, str] = {
    # Europa Continental
    "ADYEN": "ADYEN.AS",
    "ITX": "ITX.MC",
    "BFIT": "BFIT.AS",
    "SU": "SU.PA",
    "SGO": "SGO.PA",
    "TFF": "TFF.PA",
    "VRLA": "VRLA.PA",   # 2-oct-2026: era VLA.PA, que es VALNEVA (~2,5 EUR), no Verallia (~16 EUR)
    "RAA": "RAA.DE",
    "EVD": "EVD.DE",
    "ABBNE": "ABBN.SW",
    "STMN": "STMN.SW",
    "SIKA": "SIKA.SW",
    "LOTB": "LOTB.BR",
    "PRY": "PRY.MI",
    "CPR": "CPR.MI",
    "TGYM": "TGYM.MI",
    "IP": "IP.MI",       # Interpump Group (Milán) — ojo: "IP" a secas es International Paper en NYSE
    "VID": "VID.MC",
    "CBAV": "CBAV.MC",   # Clínica Baviera (Madrid)
    "RBT": "RBT.PA",     # Robertet, acciones ordinarias (los certificados son CBE.PA)
    # Asia
    # Nintendo: el Excel lleva la linea de Frankfurt (XFRA, EUR, ~46 EUR) y convierte
    # EUR->JPY con Framework Notes E4. Si aqui se apuntara a 7974.T el precio llegaria
    # en yenes (~13.000) contra unas cuentas ya convertidas: descuadre de 2 ordenes.
    # 25-ago-2026: NTO.DE dejo de devolver precio en yfinance ("possibly delisted");
    # NTO.F es la misma linea de Frankfurt y si resuelve, en EUR. Reporta en JPY.
    "NTO": "NTO.F",
    # Nórdicos
    "LIFCO B": "LIFCO-B.ST",
    "MIPS": "MIPS.ST",
    "ROKO B": "ROKO-B.ST",   # Röko AB, acción B (Nasdaq Stockholm, cotiza desde mar-2025)
    "LR": "LR.PA",       # Legrand (Francia, no Lerøy)
    # UK. Todas cotizan en peniques (GBp) y hay que mirar la moneda de REPORTE una a una:
    # HLMA, WOSG y JDG reportan en libras; KIST reporta en dolares desde el 1-ene-2024 y
    # SOM tambien (Somero Enterprise Inc. es sociedad de Delaware). Ver Framework Notes E9.
    "HLMA": "HLMA.L",
    "WOSG": "WOSG.L",
    "KIST": "KIST.L",
    "JDG": "JDG.L",
    "SOM": "SOM.L",      # Somero Enterprises (AIM). Faltaba desde el alta del 20-ago-2026
    "KSPI": "KSPI",      # Kaspi.kz cotiza en NASDAQ desde 2024
    # Suiza adicional
    "JFN": "JFN.SW",     # Jungfraubahn
    # Otros
    # International Petroleum cotiza en Toronto (CAD) y en Estocolmo (SEK). El Excel
    # lleva la linea de Toronto y convierte CAD->USD con Framework Notes E7; apuntar a
    # IPCO.ST traeria el precio en coronas contra una conversion pensada para dolares.
    "IPCO": "IPCO.TO",   # Toronto (CAD). Reporta en USD.
    # 26-ago-2026: altas nuevas. SAP a secas es el ADR de Nueva York en USD;
    # la fila del Excel usa la linea de XETRA en EUR, asi que hay que forzar .DE.
    "SAP": "SAP.DE",     # XETRA (EUR). Reporta en EUR.
    # CTVA no necesita override: cotiza y reporta en USD en Nueva York.
    "TFPM": "TFPM.TO",   # Triple Flag, Toronto
    "CSU": "CSU.TO",     # Constellation Software, Toronto
    "KRX": "KRX.IR",     # Kingspan, Irlanda
    # 2-oct-2026: faltaban desde su alta. Sin override, "COR" es Cencora (NYSE, ~300 $) y
    # "DNP" un fondo de renta de Nueva York (~10 $): el panel publicaba el precio de otra
    # empresa, un dividendo del 77% para Corticeira y TIR falsas. tests/test_tickers.py
    # impide que una fila no-USD vuelva a resolverse en un ticker de EE.UU.
    "EL": "EL.PA",       # EssilorLuxottica, París (EUR). 25-oct-2026: sin override, "EL" es Estée Lauder en Nueva York
    "LUN": "LUN.TO",     # Lundin Mining, Toronto (CAD). Reporta en USD
    "COR": "COR.LS",     # Corticeira Amorim, Lisboa (EUR)
    "DNP": "DNP.WA",     # Dino Polska, Varsovia (PLN)
    "HOME": "HOME.MC",   # Neinor Homes, Madrid (EUR). Alta 31-oct-2026 (fila 77)
    # 23-dic-2026: altas. Sin override, "NEM" es Newmont (minera de oro, NYSE) y "RMS"/"WKL" no resuelven en Europa.
    "NEM": "NEM.DE",     # Nemetschek, XETRA (EUR), fila 79
    "RMS": "RMS.PA",     # Hermès, París (EUR), fila 80
    "WKL": "WKL.AS",     # Wolters Kluwer, Ámsterdam (EUR), fila 81
    "GAW": "GAW.L",      # Games Workshop, Londres (peniques; reporta en libras), fila 82
    "AOF": "AOF.DE",     # ATOSS Software, XETRA (EUR), fila 83
    "PUUILO": "PUUILO.HE",  # Puuilo, Helsinki (EUR), fila 84
    "FSG": "FSG.L",      # Foresight Group, Londres (peniques; reporta en libras), fila 85
    "FFH": "FFH.TO",     # Fairfax, Toronto (CAD). Reporta en USD, fila 90
    "BOL": "BOL.PA",     # Bolloré, París (EUR), fila 92. Sin sufijo no resuelve; BOL.ST es Boliden
    "DRM": "DRM.TO",     # Dream Unlimited, Toronto (CAD, reporta en CAD), fila 98. Sin sufijo no resuelve
    # 31-dic-2026: altas. Sin sufijo, "III" es Information Services Group (Nasdaq) y "PSK" un fondo de preferentes (NYSE).
    "III": "III.L",      # 3i Group, Londres (peniques; reporta en libras), fila 100
    "HWDN": "HWDN.L",    # Howden Joinery, Londres (peniques; reporta en libras), fila 101
    "PSK": "PSK.TO",     # PrairieSky Royalty, Toronto (CAD, reporta en CAD), fila 102
}


def to_yf(excel_ticker: str) -> str:
    """Convierte ticker Excel a símbolo yfinance. Aplica override si existe."""
    return TICKER_YF_OVERRIDE.get(excel_ticker, excel_ticker)


def from_yf(yf_ticker: str) -> str | None:
    """Reverso: símbolo yfinance → ticker Excel original. None si no hay match."""
    for excel, yf in TICKER_YF_OVERRIDE.items():
        if yf == yf_ticker:
            return excel
    return None
