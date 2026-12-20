-- Synapse needs its own database with C collation.
CREATE DATABASE synapse WITH OWNER vindhu ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
