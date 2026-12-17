import test from "node:test";
import assert from "node:assert/strict";
import { filterAndRankBySmartSearch } from "@/lib/smart-search";
import {
  CONTACT_DEPARTMENT_OPTIONS,
  CONTACT_ROLE_OPTIONS,
  findStandardContactDepartment,
  findStandardContactRole,
  getDefaultDepartmentForRole,
  suggestStandardContactDepartment,
  suggestStandardContactRole,
} from "./contact-taxonomy";

test("all canonical contact roles and departments are unique and cross-referenced cleanly", () => {
  const roleSet = new Set<string>();
  const deptSet = new Set<string>();

  for (const dept of CONTACT_DEPARTMENT_OPTIONS) {
    const key = dept.value.toLowerCase();
    assert.equal(deptSet.has(key), false, `Duplicate department: ${dept.value}`);
    deptSet.add(key);
  }

  for (const role of CONTACT_ROLE_OPTIONS) {
    const key = role.value.toLowerCase();
    assert.equal(roleSet.has(key), false, `Duplicate role: ${role.value}`);
    roleSet.add(key);
    assert.ok(
      findStandardContactDepartment(role.defaultDepartment),
      `Role "${role.value}" references unknown defaultDepartment "${role.defaultDepartment}"`
    );
  }
});

test("maps legacy free-text roles and Thai/English departments to canonical English options", () => {
  assert.equal(suggestStandardContactRole("Owner")?.value, "Owner / Founder");
  assert.equal(suggestStandardContactRole("Purchase")?.value, "Buyer / Purchasing Officer");
  assert.equal(suggestStandardContactRole("Sales")?.value, "Sales Representative / Executive");
  assert.equal(suggestStandardContactRole("MD")?.value, "Managing Director (MD)");
  assert.equal(suggestStandardContactRole("Head of Procurement"), null); // Already canonical

  assert.equal(suggestStandardContactDepartment("Purchase")?.value, "Procurement / Purchasing");
  assert.equal(suggestStandardContactDepartment("แผนกจัดซื้อ")?.value, "Procurement / Purchasing");
  assert.equal(suggestStandardContactDepartment("Sales")?.value, "Sales & Business Development");
  assert.equal(suggestStandardContactDepartment("Procurement / Purchasing"), null); // Already canonical
});

test("auto-suggests default department for standard roles without overriding Other", () => {
  assert.equal(getDefaultDepartmentForRole("Purchasing Manager"), "Procurement / Purchasing");
  assert.equal(getDefaultDepartmentForRole("Owner / Founder"), "Executive / Management");
  assert.equal(getDefaultDepartmentForRole("Regulatory / FDA Specialist"), "Regulatory Affairs / FDA");
  assert.equal(getDefaultDepartmentForRole("Other"), null);
  assert.equal(findStandardContactRole("Head of Procurement")?.defaultDepartment, "Procurement / Purchasing");
});

test("bilingual and abbreviation search finds canonical English roles and departments", () => {
  const thaiBuyRoles = filterAndRankBySmartSearch(CONTACT_ROLE_OPTIONS, "จัดซื้อ", (o) => ({
    primary: [o.label, o.group],
    secondary: o.searchTerms,
  }));
  assert.ok(thaiBuyRoles.some((o) => o.value === "Buyer / Purchasing Officer"));

  const fdaRoles = filterAndRankBySmartSearch(CONTACT_ROLE_OPTIONS, "อย", (o) => ({
    primary: [o.label, o.group],
    secondary: o.searchTerms,
  }));
  assert.equal(fdaRoles[0]?.value, "Regulatory / FDA Specialist");

  const mdRoles = filterAndRankBySmartSearch(CONTACT_ROLE_OPTIONS, "MD", (o) => ({
    primary: [o.label, o.group],
    secondary: o.searchTerms,
  }));
  assert.equal(mdRoles[0]?.value, "Managing Director (MD)");

  const shippingDepts = filterAndRankBySmartSearch(CONTACT_DEPARTMENT_OPTIONS, "ชิปปิ้ง", (o) => ({
    primary: [o.label, o.group],
    secondary: o.searchTerms,
  }));
  assert.equal(shippingDepts[0]?.value, "Logistics & Shipping");
});
