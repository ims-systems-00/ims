import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "@/app/app-shell";
import {
  ForgotPasswordPage,
  LoginPage,
  PostLoginMembershipGate,
  PreparationScreenPage,
  RegisterPage,
  OpenDefaultOrganisationPage,
} from "@/modules/auth";
import { AssetsCategoryPage } from "@/modules/assets";
import {
  InventoryHubPage,
  PublicInventoryScanPage,
} from "@/modules/inventory";
import {
  MyTrainingPage,
  PublicMyTrainingPage,
  PublicRsvpPage,
  TrainingHubPage,
} from "@/modules/training";
import {
  AccountingConnectPage,
  BidReviewPage,
  BusinessValuePage,
  GrowthSetupPage,
  BuyerQuestionnairesPage,
  GrowthHome,
  OpportunitiesPage,
  PublicPassportPage,
  PublicProofPage,
  PublicTrustPage,
  SharedPassportPage,
  VerifyPassportPage,
  PublicValuePage,
  TendersPage,
  TrustCentrePage,
  WonWorkPage,
} from "@/modules/growth";
import { TenderHubPage } from "@/modules/tender";
import {
  ExternalAuditsListPage,
  InternalAuditsListPage,
} from "@/modules/audits";
import { BusinessPremisesListPage } from "@/modules/business-premise";
import { OrganisationDashboardPage } from "@/modules/dashboard";
import {
  FunctionalUnitDetailPage,
  FunctionalUnitsListPage,
} from "@/modules/functional-units";
import { ManagementReviewsListPage } from "@/modules/management-reviews";
import { KpiObjectivesPage } from "@/modules/kpi-objectives";
import { TagsAndCategoriesPage } from "@/modules/tags-and-categories";
import {
  DocumentDetailPage,
  DocumentModuleSourcePage,
  CertificatesPage,
  DocumentPurposePage,
  DocumentsPage,
  PublicSignPage,
  RepositoryDetailPage,
  SignatureRequestsPage,
} from "@/modules/document-management";
import {
  BuildFormPage,
  FormAnalysisPage,
  FormBuilderLayout,
  FormResponsePage,
  FormSettingsPage,
  FormSubmissionPage,
  FormsLibraryPage,
} from "@/modules/forms";
import { ComplianceToolkitPage } from "@/modules/compliance";
import { IsoJourneyPage, LiveComplianceOverviewPage } from "@/modules/live-compliance";
import { LegalRegisterPage } from "@/modules/legal-register";
import { OfisListPage } from "@/modules/ofi";
import { RisksListPage } from "@/modules/risks";
import { IncidentsListPage } from "@/modules/incidents";
import {
  CrmLicenceGate,
  CustomersListPage,
  CustomersOverviewPage,
} from "@/modules/customers";
import {
  EmailCampaignDetailPage,
  EmailCampaignsListPage,
} from "@/modules/email-campaign";
import { InvoicesListPage } from "@/modules/invoices";
import { LeavesListPage } from "@/modules/leaves";
import { CalendarPage } from "@/modules/calendar";
import {
  AslHubPage,
  PublicAslSharePage,
  PublicAslUploadPage,
} from "@/modules/supplier";
import { TasksListPage } from "@/modules/tasks";
import {
  CreateOrganisationPage,
  FlowSelectionPage,
  GoLivePage,
  MyOrganisationPage,
} from "@/modules/organisation";
import {
  PartnerApplyPage,
  PartnerDashboardPage,
} from "@/modules/partnership";
import { ReportBugPage } from "@/modules/report-bug";
import { DataImportPage } from "@/modules/data-import";
import { ActivityLogPage } from "@/modules/activity-log";
import { MyProfilePage, UsersListPage } from "@/modules/users";
import { AcceptInvitationPage } from "@/modules/invitations";
import { ContactImsPage } from "@/modules/contact-ims";
import { RegisterPublicInterestPage } from "@/modules/register-public-interest";
import { OnboardingShell } from "@/shared/layout";
import { RequireAuth } from "@/security";

/**
 * Public auth entry pages + authenticated product / onboard trees.
 * Auth0 owns credentials; V5 owns login/register/forgot-password/onboard chrome.
 */
export function App() {
  return (
    <Routes>
      <Route path="login" element={<LoginPage />} />
      <Route path="register" element={<RegisterPage />} />
      <Route path="forgot-password" element={<ForgotPasswordPage />} />
      {/* Public, token-gated external e-signing (no login). */}
      <Route path="documents/sign/:token" element={<PublicSignPage />} />
      {/* ASL public share / supplier upload portals (no login). */}
      <Route path="supplier/public/:token" element={<PublicAslSharePage />} />
      <Route path="supplier/upload/:token" element={<PublicAslUploadPage />} />
      {/* Inventory public QR scan card (no login required for read). */}
      <Route
        path="inventory/scan/:organizationId/:tag"
        element={<PublicInventoryScanPage />}
      />
      {/* Training public self-service / RSVP (token-gated, no login). */}
      <Route path="training/t/:token" element={<PublicMyTrainingPage />} />
      <Route path="training/r/:token" element={<PublicRsvpPage />} />
      {/* Growth public pages: trust page, evidence proof, investor view (no login). */}
      <Route path="trust/:slug" element={<PublicTrustPage />} />
      <Route path="share/proof/:token" element={<PublicProofPage />} />
      <Route path="share/value/:token" element={<PublicValuePage />} />
      {/* Compliance Passport: live page, private links, printed-copy checks. */}
      <Route path="passport/verify/:token?" element={<VerifyPassportPage />} />
      <Route path="passport/s/:token" element={<SharedPassportPage />} />
      <Route path="passport/:slug" element={<PublicPassportPage />} />
      {/* Public marketing surfaces (no login, not in sidebar nav). */}
      <Route path="contact" element={<ContactImsPage />} />
      <Route
        path="register-interest"
        element={<RegisterPublicInterestPage />}
      />
      {/* Invitation preview/register handoff is public; accept auto-runs when
          the user is signed in. Outside membership gate so invitees without
          an org are not forced into create-organisation. */}
      <Route
        path="auth/onboard/accept-invitation/:token"
        element={<AcceptInvitationPage />}
      />

      <Route element={<RequireAuth />}>
        <Route
          path="auth/preparation-screen"
          element={<PreparationScreenPage />}
        />
        {/* Post-login: bind the user's default organisation, then the
            dashboard. Outside the membership gate so the gate does not
            auto-bind the first organisation before the default is bound. */}
        <Route
          path="opening-workspace"
          element={<OpenDefaultOrganisationPage />}
        />
        {/* Old picker URL (bookmarks / open tabs). */}
        <Route
          path="select-organisation"
          element={<Navigate to="/opening-workspace" replace />}
        />
        <Route element={<PostLoginMembershipGate />}>
          <Route path="onboard" element={<OnboardingShell />}>
            <Route
              path="organisation"
              element={<CreateOrganisationPage />}
            />
            <Route path="flow-selection" element={<FlowSelectionPage />} />
            <Route path="go-live" element={<GoLivePage />} />
            <Route path="partner" element={<PartnerApplyPage />} />
            <Route
              index
              element={<Navigate to="/onboard/organisation" replace />}
            />
          </Route>

          <Route element={<AppShell />}>
            <Route index element={<OrganisationDashboardPage />} />
            <Route path="profile" element={<MyProfilePage />} />
            <Route path="organisation" element={<MyOrganisationPage />} />
            <Route
              path="functional-units"
              element={<FunctionalUnitsListPage />}
            />
            <Route
              path="functional-units/:id"
              element={<FunctionalUnitDetailPage />}
            />
            <Route path="users" element={<UsersListPage />} />
            <Route
              path="business-premises"
              element={<BusinessPremisesListPage />}
            />
            <Route path="risks" element={<RisksListPage />} />
            <Route path="tasks" element={<TasksListPage />} />
            <Route path="incidents" element={<IncidentsListPage />} />
            <Route
              path="audits"
              element={<Navigate to="/audits/internal" replace />}
            />
            <Route
              path="audits/internal"
              element={<InternalAuditsListPage />}
            />
            <Route
              path="audits/external"
              element={<ExternalAuditsListPage />}
            />
            <Route
              path="management-reviews"
              element={<ManagementReviewsListPage />}
            />
            <Route path="kpi-objectives" element={<KpiObjectivesPage />} />
            <Route
              path="tags-and-categories"
              element={<TagsAndCategoriesPage />}
            />
            <Route path="documents" element={<DocumentsPage />} />
            <Route
              path="documents/certificates"
              element={<CertificatesPage />}
            />
            <Route
              path="documents/modules/:sourceModule"
              element={<DocumentModuleSourcePage />}
            />
            <Route
              path="documents/overview/:purpose"
              element={<DocumentPurposePage />}
            />
            <Route
              path="documents/repositories/:id"
              element={<RepositoryDetailPage />}
            />
            <Route
              path="documents/repositories/:id/nodes/:nodeId"
              element={<DocumentDetailPage />}
            />
            <Route
              path="documents/signatures"
              element={<SignatureRequestsPage />}
            />
            <Route path="documents/forms" element={<FormsLibraryPage />} />
            <Route path="documents/forms/:formId" element={<FormBuilderLayout />}>
              <Route index element={<Navigate to="build-form" replace />} />
              <Route path="build-form" element={<BuildFormPage />} />
              <Route path="settings" element={<FormSettingsPage />} />
              <Route path="analysis" element={<FormAnalysisPage />} />
              <Route path="response" element={<FormResponsePage />} />
            </Route>
            <Route
              path="documents/forms/:formId/submission"
              element={<FormSubmissionPage />}
            />
            <Route path="ofi" element={<OfisListPage />} />
            <Route
              path="compliance"
              element={<Navigate to="/compliance/ISO%209001" replace />}
            />
            <Route
              path="compliance/live"
              element={<LiveComplianceOverviewPage />}
            />
            <Route
              path="compliance/legal-register"
              element={<LegalRegisterPage />}
            />
            <Route path="compliance/journey" element={<IsoJourneyPage />} />
            <Route
              path="compliance/:toolkitName"
              element={<ComplianceToolkitPage />}
            />
            <Route element={<CrmLicenceGate />}>
              <Route path="customers" element={<CustomersListPage />} />
              <Route
                path="customers/overview"
                element={<CustomersOverviewPage />}
              />
              <Route
                path="email-campaigns"
                element={<EmailCampaignsListPage />}
              />
              <Route
                path="email-campaigns/:id"
                element={<EmailCampaignDetailPage />}
              />
              <Route path="invoices" element={<InvoicesListPage />} />
              <Route path="leaves" element={<LeavesListPage />} />
            </Route>
            <Route
              path="partner/dashboard"
              element={<PartnerDashboardPage />}
            />
            <Route path="suppliers" element={<AslHubPage />} />
            <Route path="calendar" element={<CalendarPage />} />
            <Route path="data-import" element={<DataImportPage />} />
            <Route path="activity-log" element={<ActivityLogPage />} />
            <Route path="report-bug" element={<ReportBugPage />} />
            <Route path="inventory" element={<InventoryHubPage />} />
            <Route path="training" element={<TrainingHubPage />} />
            <Route path="training/my" element={<MyTrainingPage />} />
            <Route path="growth" element={<GrowthHome />} />
            <Route path="growth/won" element={<WonWorkPage />} />
            <Route path="growth/opportunities" element={<OpportunitiesPage />} />
            <Route path="growth/tenders" element={<TendersPage />} />
            <Route path="growth/review" element={<BidReviewPage />} />
            <Route path="growth/review/:id" element={<BidReviewPage />} />
            <Route path="growth/questionnaires" element={<BuyerQuestionnairesPage />} />
            <Route path="growth/trust" element={<TrustCentrePage />} />
            <Route path="growth/value" element={<BusinessValuePage />} />
            <Route path="growth/value/connect/:provider" element={<AccountingConnectPage />} />
            <Route path="growth/setup" element={<GrowthSetupPage />} />
            {/* Tender Autopilot: Growth › Tenders › Tender Autopilot in the sidebar. */}
            <Route path="tender" element={<TenderHubPage />} />
            {/* Legacy five-category inventory — kept reachable, hidden from nav. */}
            <Route
              path="assets"
              element={<Navigate to="/assets/hardware" replace />}
            />
            <Route
              path="assets/hardware"
              element={<AssetsCategoryPage category="hardware" />}
            />
            <Route
              path="assets/software"
              element={<AssetsCategoryPage category="software" />}
            />
            <Route
              path="assets/people"
              element={<AssetsCategoryPage category="people" />}
            />
            <Route
              path="assets/premise"
              element={<AssetsCategoryPage category="premise" />}
            />
            <Route
              path="assets/information"
              element={<AssetsCategoryPage category="information" />}
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  );
}
