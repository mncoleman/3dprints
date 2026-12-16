-- Cards: remember the probe point and pen height a calibration set the pen against, so a card can draw at that
-- height without the pen-set pause. Rows from before this have nulls and keep the pause. Safe to re-run.
alter table card_calibration add column if not exists probe_x double precision;
alter table card_calibration add column if not exists probe_y double precision;
alter table card_calibration add column if not exists pen_set_z double precision;
