describe("Reaction recording permissions policy", () => {
  it("allows same-origin camera and microphone while keeping geolocation disabled", () => {
    cy.request("/").then(({ headers }) => {
      const policy = headers["permissions-policy"];

      expect(policy, "Permissions-Policy response header").to.be.a("string");

      const directives = policy.split(",").map((directive: string) => directive.trim());

      expect(directives).to.include("camera=(self)");
      expect(directives).to.include("microphone=(self)");
      expect(directives).to.include("geolocation=()");

      // A second deny-all declaration would still block the feature.
      expect(directives).not.to.include("camera=()");
      expect(directives).not.to.include("microphone=()");
    });
  });
});
