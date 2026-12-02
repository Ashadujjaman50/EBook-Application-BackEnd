// @ts-check
import { appRoot } from "@prisma/composer";
import { rawPostgres } from "@prisma/composer-prisma-cloud";
import ebookBackendService from "./service.mjs";

export default appRoot("crazy-crimson-beaver", ({ provision }) => {
  const db = provision(rawPostgres({ name: "db" }));
  provision(ebookBackendService, { id: "ebookbackend", deps: { db } });
});
