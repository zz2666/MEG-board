#!/usr/bin/env python3
import argparse
import json
import math
import time
from datetime import datetime, timedelta

import akshare as ak
import pandas as pd


US_EASTMONEY_PREFIXES = {
    "AAPL": ["105"],
    "GOOG": ["105"],
    "GOOGL": ["105"],
    "META": ["105"],
    "MSFT": ["105"],
}


def clean(value):
    if value is None:
        return None
    try:
        if pd.isna(value):
            return None
    except TypeError:
        pass
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if isinstance(value, float) and math.isnan(value):
        return None
    return value


def number(value):
    value = clean(value)
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def parse_date(value):
    value = clean(value)
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    text = str(value).replace(" 00:00:00", "")
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%Y%m%d"):
        try:
            return datetime.strptime(text[:10] if fmt != "%Y%m%d" else text[:8], fmt)
        except ValueError:
            continue
    return None


def parse_event_datetime(value):
    value = clean(value)
    if value is None:
        return None, True
    text = str(value).strip()
    date_only = len(text) <= 10
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")), date_only
    except ValueError:
        return parse_date(text), date_only


def quarter_end_dates(limit=10):
    today = datetime.utcnow()
    ends = []
    year = today.year
    for _ in range(3):
        for month, day in [(12, 31), (9, 30), (6, 30), (3, 31)]:
            date = datetime(year, month, day)
            if date <= today:
                ends.append(date.strftime("%Y%m%d"))
        year -= 1
    return ends[:limit]


def months_between(start, end):
    if not start or not end:
        return None
    return (end.year - start.year) * 12 + end.month - start.month + 1


def period_from_dates(row, market):
    report_date = parse_date(row.get("REPORT_DATE") or row.get("STD_REPORT_DATE") or row.get("report_date"))
    start_date = parse_date(row.get("START_DATE") or row.get("start_date"))
    report_type = clean(row.get("REPORT_TYPE"))

    if market == "US" and report_type and "/" in str(report_type):
        year_text, quarter = str(report_type).split("/", 1)
        try:
            fiscal_year = int(year_text)
            fiscal_quarter = quarter.upper()
            return fiscal_year, fiscal_quarter, f"{fiscal_year} {fiscal_quarter}"
        except ValueError:
            pass

    if not report_date:
        return datetime.utcnow().year, "Q1", f"{datetime.utcnow().year} Q1"

    span = months_between(start_date, report_date)
    fiscal_year = report_date.year
    if span and span >= 10:
        return fiscal_year, "FY", f"{fiscal_year} FY"

    quarter_by_month = {3: "Q1", 6: "Q2", 9: "Q3", 12: "Q4"}
    fiscal_quarter = quarter_by_month.get(report_date.month, f"Q{((report_date.month - 1) // 3) + 1}")
    return fiscal_year, fiscal_quarter, f"{fiscal_year} {fiscal_quarter}"


def metric(name, normalized, value, unit, source, yoy_value=None, qoq_value=None, confidence=0.68):
    if value is None:
        return None
    return {
        "name": name,
        "normalized": normalized,
        "value": round(value, 4) if unit != "%" else round(value, 1),
        "unit": unit,
        "yoy": None if yoy_value is None else round(yoy_value, 1),
        "qoq": None if qoq_value is None else round(qoq_value, 1),
        "sourceAnchor": source,
        "confidence": confidence,
    }


def unit_from_currency(currency):
    if currency == "USD":
        return "USD bn"
    if currency == "HKD":
        return "HKD bn"
    return "RMB bn"


def report_from_indicator_row(row, market, currency, source_title):
    unit = unit_from_currency(currency)
    report_date = parse_date(row.get("REPORT_DATE") or row.get("STD_REPORT_DATE") or row.get("report_date"))
    release_date = parse_date(row.get("NOTICE_DATE") or row.get("最新公告日期") or row.get("公告日期"))
    fiscal_year, fiscal_quarter, period_label = period_from_dates(row, market)
    date_label = report_date.strftime("%Y-%m-%d") if report_date else period_label
    source = f"AkShare third-party data via {source_title}; reportDate={date_label}"

    if market == "CN":
        revenue = number(row.get("营业总收入-营业总收入"))
        gross_margin = number(row.get("销售毛利率"))
        gross_profit = revenue * gross_margin / 100 if revenue is not None and gross_margin is not None else None
        net_income = number(row.get("净利润-净利润"))
        metrics = [
            metric("Revenue", "revenue", None if revenue is None else revenue / 1_000_000_000, unit, source, number(row.get("营业总收入-同比增长")), number(row.get("营业总收入-季度环比增长"))),
            metric("Gross profit", "gross_profit", None if gross_profit is None else gross_profit / 1_000_000_000, unit, source, None, None, 0.62),
            metric("Gross margin", "gross_margin", gross_margin, "%", source, None, None, 0.62),
            metric("Net income attributable", "net_income_attributable", None if net_income is None else net_income / 1_000_000_000, unit, source, number(row.get("净利润-同比增长")), number(row.get("净利润-季度环比增长"))),
        ]
    else:
        net_field = "PARENT_HOLDER_NETPROFIT" if market == "US" else "HOLDER_PROFIT"
        net_yoy_field = "PARENT_HOLDER_NETPROFIT_YOY" if market == "US" else "HOLDER_PROFIT_YOY"
        net_qoq_field = "PARENT_HOLDER_NETPROFIT_QOQ" if market == "US" else "HOLDER_PROFIT_QOQ"
        metrics = [
            metric("Revenue", "revenue", number(row.get("OPERATE_INCOME")) / 1_000_000_000 if number(row.get("OPERATE_INCOME")) is not None else None, unit, source, number(row.get("OPERATE_INCOME_YOY")), number(row.get("OPERATE_INCOME_QOQ"))),
            metric("Gross profit", "gross_profit", number(row.get("GROSS_PROFIT")) / 1_000_000_000 if number(row.get("GROSS_PROFIT")) is not None else None, unit, source, number(row.get("GROSS_PROFIT_YOY")), number(row.get("GROSS_PROFIT_QOQ"))),
            metric("Gross margin", "gross_margin", number(row.get("GROSS_PROFIT_RATIO")), "%", source, number(row.get("GROSS_PROFIT_RATIO_YOY")), None),
            metric("Net income attributable", "net_income_attributable", number(row.get(net_field)) / 1_000_000_000 if number(row.get(net_field)) is not None else None, unit, source, number(row.get(net_yoy_field)), number(row.get(net_qoq_field))),
        ]

    return {
        "fiscalYear": fiscal_year,
        "fiscalQuarter": fiscal_quarter,
        "periodLabel": period_label,
        "reportDate": report_date.strftime("%Y-%m-%d") if report_date else None,
        "releaseDate": release_date.strftime("%Y-%m-%d") if release_date else None,
        "currencyUnit": unit,
        "metrics": [item for item in metrics if item is not None],
    }


def source_url(args):
    if args.market == "HK":
        return f"https://emweb.securities.eastmoney.com/PC_HKF10/NewFinancialAnalysis/index?type=web&code={args.hkex_code}"
    if args.market == "US":
        symbol = args.ticker.split(".")[0]
        return f"https://emweb.eastmoney.com/PC_USF10/pages/index.html?code={symbol}&type=web&color=w#/cwfx/zyzb"
    return "https://data.eastmoney.com/bbsj/"


def market_label(market):
    if market == "US":
        return "美股"
    if market == "CN":
        return "A股"
    return "港股"


def signed_pct(value):
    sign = "+" if value > 0 else ""
    return f"{sign}{value:.1f}%"


def normalize_price_date(value):
    parsed = parse_date(value)
    return parsed.date() if parsed else None


def price_row(row):
    trade_date = normalize_price_date(row.get("日期"))
    open_price = number(row.get("开盘"))
    close_price = number(row.get("收盘"))
    if not trade_date or open_price is None or close_price is None:
        return None
    return {
        "date": trade_date,
        "open": open_price,
        "close": close_price,
        "volume": number(row.get("成交量") or row.get("volume")),
        "turnoverRate": number(row.get("换手率") or row.get("turnover_rate")),
    }


def us_hist_symbols(ticker):
    symbol = ticker.split(".")[0].upper()
    prefixes = US_EASTMONEY_PREFIXES.get(symbol, ["105", "106", "107"])
    return [f"{prefix}.{symbol}" for prefix in prefixes]


def call_with_retry(operation, attempts=3):
    last_error = None
    for attempt in range(attempts):
        try:
            return operation()
        except Exception as error:
            last_error = error
            if attempt < attempts - 1:
                time.sleep(1 + attempt)
    raise last_error


def fetch_price_rows(args, start_date, end_date):
    if args.market == "HK":
        symbol = (args.hkex_code or args.ticker.split(".")[0]).zfill(5)
        df = call_with_retry(
            lambda: ak.stock_hk_hist(symbol=symbol, period="daily", start_date=start_date, end_date=end_date, adjust="")
        )
    elif args.market == "CN":
        symbol = args.ticker.split(".")[0].zfill(6)
        df = call_with_retry(
            lambda: ak.stock_zh_a_hist(symbol=symbol, period="daily", start_date=start_date, end_date=end_date, adjust="")
        )
    else:
        df = pd.DataFrame()
        for symbol in us_hist_symbols(args.ticker):
            df = call_with_retry(
                lambda: ak.stock_us_hist(symbol=symbol, period="daily", start_date=start_date, end_date=end_date, adjust="")
            )
            if not df.empty:
                break

    if df.empty:
        return []

    rows = []
    for raw in df.to_dict(orient="records"):
        item = price_row(raw)
        if item:
            rows.append(item)
    return sorted(rows, key=lambda item: item["date"])


def benchmark_args(args):
    if args.market == "US":
        ticker, hkex_code, label = "QQQ", "", "Nasdaq-100 ETF (QQQ)"
    elif args.market == "HK":
        ticker, hkex_code, label = "3033.HK", "03033", "Hang Seng TECH ETF (3033.HK)"
    else:
        ticker, hkex_code, label = "159915.SZ", "", "ChiNext ETF (159915.SZ)"
    return argparse.Namespace(market=args.market, ticker=ticker, hkex_code=hkex_code), label


def event_window(rows, event_date, event_session):
    previous = next((row for row in reversed(rows) if row["date"] < event_date), None)
    same_day = next((row for row in rows if row["date"] == event_date), None)
    following = next((row for row in rows if row["date"] > event_date), None)
    if event_session == "pre-market":
        return previous, same_day or following
    if event_session == "intraday":
        return previous, same_day or following
    if event_session == "post-market":
        return same_day or previous, following
    baseline = same_day or previous
    return baseline, following


def event_session(args, event_dt, date_only):
    if date_only:
        return "date-only"
    minutes = event_dt.hour * 60 + event_dt.minute
    close_minutes = 15 * 60 if args.market == "CN" else 16 * 60
    if minutes < 9 * 60 + 30:
        return "pre-market"
    if minutes >= close_minutes:
        return "post-market"
    return "intraday"


def build_market_reaction(args, report):
    event_text = report.get("releaseDate")
    event_dt, date_only = parse_event_datetime(event_text)
    if not event_dt:
        return None

    start = (event_dt - timedelta(days=10)).strftime("%Y%m%d")
    end = (event_dt + timedelta(days=14)).strftime("%Y%m%d")
    rows = fetch_price_rows(args, start, end)
    if len(rows) < 2:
        return None

    event_date = event_dt.date()
    session = event_session(args, event_dt, date_only)
    baseline, reaction = event_window(rows, event_date, session)
    if not baseline or not reaction or baseline["close"] == 0:
        return None

    close_change = (reaction["close"] / baseline["close"] - 1) * 100
    open_change = (reaction["open"] / baseline["close"] - 1) * 100
    volume_change = None
    if baseline.get("volume") and reaction.get("volume") is not None:
        volume_change = (reaction["volume"] / baseline["volume"] - 1) * 100

    benchmark_label = None
    benchmark_change = None
    excess_return = None
    try:
        benchmark_config, benchmark_label = benchmark_args(args)
        benchmark_rows = fetch_price_rows(benchmark_config, start, end)
        benchmark_baseline, benchmark_reaction = event_window(benchmark_rows, event_date, session)
        if benchmark_baseline and benchmark_reaction and benchmark_baseline["close"]:
            benchmark_change = (benchmark_reaction["close"] / benchmark_baseline["close"] - 1) * 100
            excess_return = close_change - benchmark_change
    except Exception:
        benchmark_label = None

    return {
        "summary": (
            f"{market_label(args.market)}财报后首个交易日收盘 {signed_pct(close_change)}，"
            f"开盘 {signed_pct(open_change)}（{reaction['date'].isoformat()}，"
            f"基准为 {baseline['date'].isoformat()} 收盘，AkShare/EastMoney 历史行情，{session} 口径）。"
        ),
        "source": (
            f"AkShare/EastMoney daily bars; baselineClose={baseline['close']}; "
            f"reactionOpen={reaction['open']}; reactionClose={reaction['close']}"
        ),
        "data": {
            "baselineDate": baseline["date"].isoformat(),
            "reactionDate": reaction["date"].isoformat(),
            "baselineClose": baseline["close"],
            "reactionOpen": reaction["open"],
            "reactionClose": reaction["close"],
            "openChangePct": round(open_change, 4),
            "closeChangePct": round(close_change, 4),
            "currency": args.currency,
            "provider": "AkShare/EastMoney",
            "methodology": "Announcement-session baseline close to first tradable reaction-window open and close.",
            "eventSession": session,
            "baselineVolume": baseline.get("volume"),
            "reactionVolume": reaction.get("volume"),
            "volumeChangePct": None if volume_change is None else round(volume_change, 4),
            "turnoverRate": reaction.get("turnoverRate"),
            "benchmarkLabel": benchmark_label,
            "benchmarkChangePct": None if benchmark_change is None else round(benchmark_change, 4),
            "excessReturnPct": None if excess_return is None else round(excess_return, 4),
            "status": "estimated",
        },
    }


def attach_market_reaction(args, reports):
    if not reports:
        return reports
    try:
        reaction = build_market_reaction(args, reports[0])
    except Exception as error:
        reports[0]["marketReactionError"] = str(error)
        return reports

    if reaction:
        reports[0]["marketReaction"] = reaction["summary"]
        reports[0]["marketReactionSource"] = reaction["source"]
        reports[0]["marketReactionData"] = reaction["data"]
    return reports


def fetch_hk(args):
    symbol = args.hkex_code.zfill(5)
    df = ak.stock_financial_hk_analysis_indicator_em(symbol=symbol, indicator="报告期")
    return [
        report_from_indicator_row(row, "HK", args.currency, "AkShare/EastMoney HK financial indicators")
        for row in df.head(args.limit).to_dict(orient="records")
    ]


def fetch_us(args):
    symbol = args.ticker.split(".")[0]
    df = ak.stock_financial_us_analysis_indicator_em(symbol=symbol, indicator="单季报")
    return [
        report_from_indicator_row(row, "US", args.currency, "AkShare/EastMoney US financial indicators")
        for row in df.head(args.limit).to_dict(orient="records")
    ]


def cninfo_url(symbol, year, quarter):
    category_by_quarter = {"Q1": "一季报", "Q2": "半年报", "Q3": "三季报", "FY": "年报", "Q4": "年报"}
    category = category_by_quarter.get(quarter, "")
    try:
        df = ak.stock_zh_a_disclosure_report_cninfo(
            symbol=symbol,
            market="沪深京",
            category=category,
            start_date=f"{year}0101",
            end_date=f"{year}1231",
        )
    except Exception:
        return None
    if df.empty:
        return None
    link = clean(df.iloc[0].get("公告链接"))
    return str(link) if link else None


def fetch_cn(args):
    symbol = args.ticker.split(".")[0]
    reports = []
    for date in quarter_end_dates(limit=args.limit + 4):
        df = ak.stock_yjbb_em(date=date)
        if "股票代码" not in df.columns:
            continue
        matched = df[df["股票代码"].astype(str).str.zfill(6) == symbol.zfill(6)]
        if matched.empty:
            continue
        row = matched.iloc[0].to_dict()
        report_date = datetime.strptime(date, "%Y%m%d")
        row["report_date"] = report_date.strftime("%Y-%m-%d")
        quarter = {3: "Q1", 6: "Q2", 9: "Q3", 12: "FY"}[report_date.month]
        row["REPORT_DATE"] = row["report_date"]
        row["START_DATE"] = f"{report_date.year}-01-01"
        reports.append(report_from_indicator_row(row, "CN", args.currency, "AkShare/EastMoney A-share earnings report"))
        if len(reports) >= args.limit:
            break
    if reports:
        reports[0]["sourceUrl"] = cninfo_url(symbol, reports[0]["fiscalYear"], reports[0]["fiscalQuarter"])
    return reports


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--company", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--market", required=True, choices=["HK", "US", "CN"])
    parser.add_argument("--ticker", required=True)
    parser.add_argument("--hkex-code", default="")
    parser.add_argument("--currency", default="RMB", choices=["RMB", "USD", "HKD"])
    parser.add_argument("--limit", type=int, default=8)
    parser.add_argument("--known-release-date", default="")
    args = parser.parse_args()

    if args.market == "HK":
        reports = fetch_hk(args)
    elif args.market == "US":
        reports = fetch_us(args)
    else:
        reports = fetch_cn(args)
    if reports and args.known_release_date:
        reports[0]["releaseDate"] = parse_date(args.known_release_date).strftime("%Y-%m-%d")
    reports = attach_market_reaction(args, reports)

    payload = {
        "ok": True,
        "provider": "akshare",
        "companyId": args.company,
        "companyName": args.name,
        "market": args.market,
        "ticker": args.ticker,
        "sourceTitle": "AkShare third-party financial indicators",
        "sourceUrl": reports[0].get("sourceUrl") if reports and reports[0].get("sourceUrl") else source_url(args),
        "reports": reports,
    }
    print(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
