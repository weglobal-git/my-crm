/**
 * Shrinking grandfather baselines for UI Design System Tier-2 guards.
 * NEVER add files here. Remove entries as Phases 3-4 migrate remaining legacy components
 * onto @/components/ui/overlays and remove legacy shadow/animate-in classes.
 */

export const LEGACY_RAW_OVERLAY_FILES = new Set([]);

export const LEGACY_SHADOW_FILES = new Set([
  "src/components/calendar/CalendarDayCell.tsx",
  "src/components/dashboard/AnnualSalesReportTable.tsx",
  "src/components/dashboard/WorldMapSection.tsx",
  "src/components/dashboard/WorldMapSvg.tsx",
  "src/components/layout/GlobalFactoryReadyAlertStack.tsx",
  "src/components/layout/WelcomeLogin.tsx",
  "src/components/pipeline/AcceleratorQuestionCard.tsx",
  "src/components/pipeline/PipelineSearch.tsx",
  "src/components/pipeline/ltc/LtcAccountRow.tsx",
  "src/components/pipeline/ltc/LtcPillButton.tsx",
  "src/components/product/ExportPricingSimulation.tsx",
  "src/components/product/SortableVariantCard.tsx",
  "src/components/ui/SearchableSelect.tsx",
  "src/components/user/UserProfileClient.tsx",
]);

export const LEGACY_DEAD_ANIMATE_FILES = new Set([
  "src/components/contact/AccountSearch.tsx",
  "src/components/contact/AddressAutocomplete.tsx",
  "src/components/dashboard/SalesSummarySection.tsx",
  "src/components/dashboard/WorldMapSection.tsx",
  "src/components/pipeline/ActivityFeedTab.tsx",
  "src/components/pipeline/CardTypeFilter.tsx",
  "src/components/pipeline/CustomerTab.tsx",
  "src/components/pipeline/EditDealSubBar.tsx",
  "src/components/pipeline/PipelineSearch.tsx",
  "src/components/pipeline/ltc/LtcAccountRow.tsx",
  "src/components/product/ProductSearch.tsx",
  "src/components/system/PermissionMatrix.tsx",
  "src/components/ui/AccountTypeSelect.tsx",
  "src/components/ui/AddressTypeSelect.tsx",
  "src/components/ui/EmailInput.tsx",
  "src/components/ui/PhoneInputWithCountry.tsx",
]);
