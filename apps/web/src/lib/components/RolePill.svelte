<script lang="ts">
	import { ROLE_CLASS, ROLE_COLOR, roleLabel, type Role } from '#lib/labels.ts';

	let { role }: { role: Role } = $props();
</script>

<span class="pill {ROLE_CLASS[role]}" style:--c={ROLE_COLOR[role]}>{roleLabel(role)}</span>
