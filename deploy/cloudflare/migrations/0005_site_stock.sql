-- What each hospital last published of its stock, for browsing. stock is the whole summary, as JSON.
CREATE TABLE site_stock (site_id TEXT PRIMARY KEY REFERENCES sites (id), stock TEXT NOT NULL);
