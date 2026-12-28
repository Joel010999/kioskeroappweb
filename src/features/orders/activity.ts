export type ActivityActor = {
  actor_name?: string | null;
};

export function activityActorLabel(event: ActivityActor) {
  return event.actor_name || "Actor no registrado";
}
