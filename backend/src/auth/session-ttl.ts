/**
 * How long a sign-in lasts, counted from the moment it happens. Activity does
 * not extend it and inactivity does not shorten it: the token simply expires.
 */
export const SESSION_TTL = '8d';

/** How long a sign-in lasts when "Keep me logged in" is ticked. */
export const REMEMBERED_SESSION_TTL = '30d';
