# Existing Architecture

## Repository Evidence

Canonical repository: https://github.com/TrevosAxiom/riffy-search-exgex

Base inspected for Stage 1: 726fc3d6b9eae9c5c8f65a2aded4f7b1996efdc2 (main).
The tracked plugin header declares this repository as its Update URI and
reports version 0.2.72. The repository contains both application domains:

- wp-content/plugins/rifnote-search: WordPress PHP services and React/Vite UI.
- infra/data-engine: Node/Fastify API and PostgreSQL/Redis infrastructure.

No repository AGENTS.md was found. The existing release workflow packages
only the WordPress plugin on version-tag pushes or manual dispatch.

This evidence establishes the repository for future Agent OS source review.
It does not prove every currently deployed file matches main. No production
host was contacted while preparing the Stage 1 review commit.

## Data Ownership

WordPress owns human identities, roles, editorial records, private Weblists
and user preferences. The data engine owns external stories and feed state.
Typesense/search results are derived views, not independent editorial truth.
Football APIs are accessed through the existing cache ownership boundary.

Agent OS preserves those boundaries. It has no direct production database
credentials and no live owner-service adapters in this milestone. Existing
search and extractive behavior remains independent of Agent OS availability.

Private deployment inventory, account identities, incident records, server
addresses and workstation-specific paths are intentionally excluded here.
