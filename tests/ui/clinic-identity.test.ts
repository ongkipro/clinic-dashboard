import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClinicAccent, ClinicLogo, ClinicLogoProvider } from "../../src/components/clinic-logo";
import { Brand } from "../../src/components/shell/frame";
import { clinicInitials } from "../../src/components/templates/person";
import { checkAccent, COLORS, readableAccent } from "../../src/styles/tokens";

describe("clinic identity in the staff app", () => {
  it("Brand with a logo draws the img and no letters; without one it draws the letters", () => {
    const letters = clinicInitials("Klinik Cantik");
    const brand = () => createElement(Brand, {
      mark: createElement(ClinicLogo, { fallback: letters }),
      name: "Klinik Cantik",
      sub: "Owner",
    });

    const withLogo = renderToStaticMarkup(createElement(ClinicLogoProvider, { src: "/masuk/klinik/k1/logo.png" }, brand()));
    expect(withLogo).toContain('<img src="/masuk/klinik/k1/logo.png"');
    expect(withLogo).not.toContain(`>${letters}<`);

    const withoutLogo = renderToStaticMarkup(createElement(ClinicLogoProvider, {}, brand()));
    expect(withoutLogo).not.toContain("<img");
    expect(withoutLogo).toContain(`>${letters}<`);
  });

  it("the icon rail draws the square icon, and the letters when the clinic has only a logo", () => {
    const rail = (props: { src?: string; icon?: string }) => renderToStaticMarkup(createElement(ClinicLogoProvider, props, createElement(ClinicLogo, { icon: true, fallback: "KC" })));
    expect(rail({ src: "/logo.png", icon: "/icon.png" })).toContain('src="/icon.png"');
    expect(rail({ src: "/logo.png" })).toBe("KC");
  });

  it("darkens an unreadable accent and ignores invalid values like 'red;}'", () => {
    const bad = "#FFFF00";
    expect(checkAccent(bad).ok).toBe(false);
    const darkened = readableAccent(bad).accent;
    expect(darkened).not.toBe(bad);
    expect(checkAccent(darkened).ok).toBe(true);
    expect(renderToStaticMarkup(createElement(ClinicAccent, { accent: bad }))).toContain(`:root{--tint:${darkened}}`);

    expect(renderToStaticMarkup(createElement(ClinicAccent, { accent: "red;}" }))).toBe("");
    expect(renderToStaticMarkup(createElement(ClinicAccent, { accent: COLORS.tint }))).toBe("");
    expect(renderToStaticMarkup(createElement(ClinicAccent, {}))).toBe("");
  });

  it("ClinicAccent draws the rule and toggles media via its ref callback and cleanup", () => {
    const el = ClinicAccent({ accent: "#8A2E5C" });
    expect(el).not.toBeNull();
    expect(renderToStaticMarkup(el)).toContain(":root{--tint:#8A2E5C}");
    const ref = (el as { props: { ref?: (node: { media: string } | null) => (() => void) | void } }).props.ref;
    expect(typeof ref).toBe("function");
    const node = { media: "not all" };
    const cleanup = ref!(node);
    expect(node.media).toBe("");
    expect(typeof cleanup).toBe("function");
    cleanup!();
    expect(node.media).toBe("not all");
  });
});
