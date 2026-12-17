/**
 * Tiny pictures for tests: each is right in shape for core's `checkAvatarPicture` (its first bytes, its size field, how it
 * ends) and is 96 by 96, but none is meant to be drawn. Made up; nothing here is a photograph or a person.
 */

/** A PNG with only its header and end chunks. */
export const PICTURE_PNG =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAAAAAAAAAAAAAElFTkSuQmCC";
/** A JPEG with only a frame header. */
export const PICTURE_JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/wAALCABgAGABAREA/9k=";
/** A lossless WebP with only its header. */
export const PICTURE_WEBP = "data:image/webp;base64,UklGRhkAAABXRUJQVlA4TA0AAAAvX8AXAAAAAAAAAAAA";
