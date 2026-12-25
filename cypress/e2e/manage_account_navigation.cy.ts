const accountActions = [
  { label: "Edit Profile", href: "/settings" },
  { label: "Manage Preferences", href: "/settings" },
  { label: "View Billing", href: "/account/subscription" },
  { label: "Security Settings", href: "/account" },
] as const;

describe("Manage Account navigation", () => {
  accountActions.forEach(({ label, href }) => {
    it(`navigates "${label}" to ${href}`, () => {
      cy.visit("/manage-account");

      cy.contains("a", label)
        .should("be.visible")
        .and("have.attr", "href", href)
        .click();

      cy.location("pathname", { timeout: 10000 }).should("eq", href);
    });
  });
});
