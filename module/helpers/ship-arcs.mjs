/** The firing arcs of large craft, by the type of ship. */
const SHIP_ARCS = {
  dropship_spheroid: [
    { key: 'nose', label: 'Nose' }, { key: 'aft', label: 'Aft' },
    { key: 'leftFront', label: 'Left Front' }, { key: 'rightFront', label: 'Right Front' },
    { key: 'leftRear', label: 'Left Rear' }, { key: 'rightRear', label: 'Right Rear' }
  ],
  dropship_aerodyne: [
    { key: 'nose', label: 'Nose' }, { key: 'aft', label: 'Aft' },
    { key: 'lwFront', label: 'Left Wing Front' }, { key: 'rwFront', label: 'Right Wing Front' },
    { key: 'lwRear', label: 'Left Wing Rear' }, { key: 'rwRear', label: 'Right Wing Rear' }
  ],
  warship: [
    { key: 'nose', label: 'Nose' }, { key: 'aft', label: 'Aft' },
    { key: 'lwFront', label: 'Left Wing Front' }, { key: 'rwFront', label: 'Right Wing Front' },
    { key: 'lwRear', label: 'Left Wing Rear' }, { key: 'rwRear', label: 'Right Wing Rear' },
    { key: 'leftBroadside', label: 'Left Broadside' }, { key: 'rightBroadside', label: 'Right Broadside' }
  ],
  jumpship: [
    { key: 'nose', label: 'Nose' }, { key: 'aft', label: 'Aft' },
    { key: 'leftFront', label: 'Left Front' }, { key: 'rightFront', label: 'Right Front' },
    { key: 'leftRear', label: 'Left Rear' }, { key: 'rightRear', label: 'Right Rear' }
  ]
};

SHIP_ARCS.station = SHIP_ARCS.jumpship;

/** A ship's arcs: [{ key, label }]. */
export function shipArcs(shipType) {
  return SHIP_ARCS[shipType] || SHIP_ARCS.dropship_spheroid;
}
