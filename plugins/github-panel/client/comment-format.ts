export function formatMinimizedReason(reason: string | null): string {
	if (!reason) {
		return "";
	}
	const text = reason.trim().replaceAll("_", " ").toLowerCase();
	return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}
