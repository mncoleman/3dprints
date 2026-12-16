-- Cards pictures: the small grayscale working copy of each picture placed on a card.
-- Only a normalised copy (at most 512 px on a side, at most 256 KB) is kept, never the uploaded original.
-- The pen strokes are rebuilt from it on the server every time a job is built, so style, detail and size
-- can change after upload. Designs reference a picture by id inside card_designs.doc / doc_back ("images").
-- Apply with: psql "$DATABASE_URL" -f db/migrations/053-card-images.sql

create table if not exists card_images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  width int not null check (width between 1 and 512),
  height int not null check (height between 1 and 512),
  gray bytea not null check (octet_length(gray) = width * height),
  created_at timestamptz not null default now()
);
create index if not exists card_images_user_idx on card_images (user_id, created_at desc);
