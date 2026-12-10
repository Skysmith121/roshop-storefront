/** How many experiences a shop may offer. Extra rows are kept in the database, never deleted; shop_experiences_usable (see the SQL) applies the same numbers when reading. */
export const FREE_EXPERIENCE_LIMIT = 30;
export const PREMIUM_EXPERIENCE_LIMIT = 250;

export const experienceLimit = (premium: boolean) => (premium ? PREMIUM_EXPERIENCE_LIMIT : FREE_EXPERIENCE_LIMIT);
