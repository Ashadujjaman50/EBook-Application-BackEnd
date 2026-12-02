// @ts-check
import node from "@prisma/composer/node";
import { compute, rawPostgres } from "@prisma/composer-prisma-cloud";

export default compute({
  name: "ebook-backend",
  deps: { db: rawPostgres() },
  build: node({
    module: import.meta.url,
    dir: "dist",
    entry: "index.js",
    dependencies: "external",
  }),
});
