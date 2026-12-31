export function toggleName(names: string[], name: string) {
	return names.includes(name)
		? names.filter((item) => item !== name)
		: [...names, name];
}

export function labelChanges(original: string[], selected: string[]) {
	return {
		add: selected.filter((name) => !original.includes(name)),
		remove: original.filter((name) => !selected.includes(name)),
	};
}
