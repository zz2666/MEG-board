import test from "node:test";
import assert from "node:assert/strict";
import { parseSecFilingSegments } from "@/lib/sources/sec-segment-parser";

function parse(companyId: string, revenue: number, html: string, periodLabel = "2026 Q1") {
  return parseSecFilingSegments({
    companyId,
    html,
    revenue,
    periodLabel,
    sourceUrl: "https://www.sec.gov/example",
  });
}

test("extracts Alphabet segment revenue from the current-year filing column", () => {
  const segments = parse("alphabet", 119.796, `
    <table>
      <tr><td>Google Services total</td><td>82,543</td><td>&#160;</td><td>94,540</td><td>159,807</td><td>184,177</td></tr>
      <tr><td>Google Cloud</td><td>13,624</td><td>&#160;</td><td>24,768</td><td>25,884</td><td>44,796</td></tr>
      <tr><td>Other Bets</td><td>373</td><td>&#160;</td><td>382</td><td>823</td><td>793</td></tr>
      <tr><td>Other Bets</td><td>( 1,246 )</td><td>( 1,799 )</td><td>( 2,472 )</td><td>( 3,899 )</td></tr>
      <tr><td>Total revenues</td><td>96,428</td><td>119,796</td></tr>
    </table>
  `, "2026 Q2");
  assert.deepEqual(segments.map((segment) => segment.revenue), [94.54, 24.768, 0.382]);
  assert.deepEqual(segments[0].history?.map((point) => point.periodLabel), ["2025 Q2", "2026 Q2"]);
});

test("does not confuse Meta segment losses with segment revenue", () => {
  const segments = parse("meta", 56.311, `
    <table>
      <tr><td>Family of Apps</td><td>55,909</td><td>&#160;</td><td>41,902</td></tr>
      <tr><td>Reality Labs</td><td>402</td><td>&#160;</td><td>412</td></tr>
      <tr><td>Total revenue</td><td>56,311</td><td>42,314</td></tr>
    </table>
    <table>
      <tr><td>Family of Apps</td><td>26,900</td><td>21,765</td><td>24%</td></tr>
      <tr><td>Reality Labs</td><td>(4,028)</td><td>(4,210)</td><td>4%</td></tr>
    </table>
  `);
  assert.deepEqual(segments.map((segment) => segment.revenue), [55.909, 0.402]);
});

test("extracts all five Apple product and services rows", () => {
  const segments = parse("apple", 111.184, `
    <table>
      <tr><td>iPhone &#174;</td><td>56,994</td><td>46,841</td><td>142,263</td><td>115,979</td></tr>
      <tr><td>Mac</td><td>8,399</td><td>7,949</td><td>16,785</td><td>16,936</td></tr>
      <tr><td>iPad</td><td>6,914</td><td>6,402</td><td>15,509</td><td>14,490</td></tr>
      <tr><td>Wearables, Home and Accessories</td><td>7,901</td><td>7,522</td><td>19,394</td><td>19,269</td></tr>
      <tr><td>Services</td><td>30,976</td><td>26,645</td><td>60,989</td><td>52,985</td></tr>
      <tr><td>Total net sales</td><td>111,184</td><td>95,359</td></tr>
    </table>
    <table><tr><td>Services</td><td>76.7%</td><td>75.7%</td></tr></table>
  `, "2026 Q2");
  assert.equal(segments.length, 5);
  assert.equal(segments.find((segment) => segment.name === "Services")?.revenue, 30.976);
});

test("extracts Microsoft segment revenue from the row following each segment heading", () => {
  const segments = parse("microsoft", 82.886, `
    <table>
      <tr><td>Productivity and Business Processes</td></tr>
      <tr><td></td></tr>
      <tr><td>Revenue</td><td>&#160;</td><td>35,013</td><td>29,944</td><td>102,149</td><td>87,698</td></tr>
      <tr><td>Intelligent Cloud</td></tr>
      <tr><td></td></tr>
      <tr><td>Revenue</td><td>&#160;</td><td>34,681</td><td>26,751</td><td>98,485</td><td>76,387</td></tr>
      <tr><td>More Personal Computing</td></tr>
      <tr><td></td></tr>
      <tr><td>Revenue</td><td>&#160;</td><td>13,192</td><td>13,371</td><td>41,198</td><td>41,198</td></tr>
    </table>
  `, "2026 Q3");
  assert.deepEqual(segments.map((segment) => segment.revenue), [35.013, 34.681, 13.192]);
  assert.equal(segments.reduce((sum, segment) => sum + (segment.revenue ?? 0), 0), 82.886);
});

test("rejects incomplete segment tables instead of publishing partial coverage", () => {
  const segments = parse("alphabet", 119.796, `
    <table><tr><td>Google Services</td><td>82,543</td><td>94,540</td></tr></table>
  `, "2026 Q2");
  assert.deepEqual(segments, []);
});
