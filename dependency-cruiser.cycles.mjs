import graphConfig from "./dependency-cruiser.config.mjs";

/** @type {import("dependency-cruiser").IConfiguration} */
const config = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    ...graphConfig.options,
    includeOnly: "^(src|convex|shared)/",
    exclude: {
      path: [
        "^convex/_generated/",
        "\\.(test|spec)\\.[cm]?[jt]sx?$",
        "\\.d\\.[cm]?ts$",
        "(^|/)__tests__/",
      ],
    },
  },
};

export default config;
