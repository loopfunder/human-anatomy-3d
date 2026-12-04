// Generates the opening 100 everyday CC0 3D object slots (o0001..o0100) for Ten Thousand Blender Objects.
// Slots o0001..o0006 are founding sculpted Blender seeds; o0007..o0100 are open tickets.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ITEMS_DIR = join(ROOT, 'desk/items');
const SEED_IDS = new Set(['o0001', 'o0002', 'o0003', 'o0004', 'o0005', 'o0006']);

const TIER_SPEC = {
  starter: {
    points: 1,
    effort: { minutes: 12, model: 'light', label: 'light effort' },
    min_triangles: 1200,
    max_triangles: 8000,
    min_parts: 3,
    min_materials: 2,
    min_surface_area_m2: 0.12,
    min_off_axis_area_share: 0.15,
    min_distinct_normals: 18,
    min_distance: 0.04,
  },
  standard: {
    points: 3,
    effort: { minutes: 25, model: 'standard', label: 'standard effort' },
    min_triangles: 4500,
    max_triangles: 24000,
    min_parts: 5,
    min_materials: 3,
    min_surface_area_m2: 0.25,
    min_off_axis_area_share: 0.15,
    min_distinct_normals: 22,
    min_distance: 0.05,
  },
  showcase: {
    points: 6,
    effort: { minutes: 50, model: 'heavy', label: 'heavy effort' },
    min_triangles: 12000,
    max_triangles: 55000,
    min_parts: 8,
    min_materials: 4,
    min_surface_area_m2: 0.45,
    min_off_axis_area_share: 0.15,
    min_distinct_normals: 28,
    min_distance: 0.06,
  },
};

const CATALOG = [
  // 6 Founding Sculpted Seeds (o0001..o0006)
  ['starter', 'kitchen', 'Espresso Moka Pot', [0.8, 0.8], 1.2, 'Octagonal faceted cast-aluminum stovetop espresso maker with tapered upper chamber, matte black bakelite handle, lid finial, and pouring spout.'],
  ['standard', 'lighting', 'Brass Banker Desk Lamp', [1.0, 1.0], 1.4, 'Weighted stepped brass pedestal desk lamp with curved gooseneck arm, cased emerald-glass trough shade, and beaded brass pull chain.'],
  ['standard', 'tech', 'Twin-Lens Reflex Camera', [0.9, 0.9], 1.2, 'Classic medium-format twin-lens reflex camera with leatherette body, dual ringed chrome lenses, folding waist-level finder hood, and knurled advance knobs.'],
  ['standard', 'furniture', 'Bentwood Bistro Chair', [1.4, 1.4], 1.8, 'Steam-bent beechwood cafe chair with arched backrest loop, circular woven cane seat, under-seat stretcher ring, and gently splayed legs.'],
  ['standard', 'botanical', 'Terracotta Bonsai Planter', [1.2, 1.2], 1.5, 'Footed glazed ceramic bonsai tray holding a winding multi-branch pine trunk, river-stone moss bed, and sculpted layered foliage pads.'],
  ['starter', 'music', 'Brass Mechanical Metronome', [0.8, 0.8], 1.2, 'Tapered walnut pyramid cabinet with recessed brushed-brass tempo scale, angled steel pendulum rod, sliding trapezoid weight, and side winding key.'],

  // Open everyday CC0 objects (o0007..o0100)
  ['starter', 'kitchen', 'Cast-Iron Dutch Oven', [1.0, 1.0], 1.0, 'Enamelled heavy cast-iron Dutch oven with looped side handles, concentric flanged lid, and brushed brass lid knob.'],
  ['starter', 'kitchen', 'Gooseneck Pour-Over Kettle', [1.0, 1.0], 1.1, 'Matte steel pour-over coffee kettle with slender S-curved gooseneck spout, counterbalanced wooden handle, and vented finial lid.'],
  ['starter', 'kitchen', 'Ceramic Teapot with Bamboo Handle', [1.0, 1.0], 1.1, 'Wheel-thrown stoneware teapot with curved spout, arched bent-bamboo handle anchored to brass lugs, and recessed knobbed lid.'],
  ['starter', 'kitchen', 'Wooden Pepper Mill', [0.6, 0.6], 1.1, 'Lathe-turned walnut tabletop pepper grinder with waisted silhouette, stainless waist ring, and knurled brass tension finial.'],
  ['starter', 'kitchen', 'Copper Saucepan with Lid', [1.2, 0.8], 0.9, 'Hammered copper saucepan with riveted long cast-iron handle, rolled rim, and domed lid with arched handle.'],
  ['starter', 'kitchen', 'French Press Coffee Carafe', [0.8, 0.8], 1.2, 'Borosilicate glass carafe cradled in a ribbed steel frame with curved handle, domed lid, and central plunger knob.'],
  ['starter', 'kitchen', 'Marble Mortar and Pestle', [0.9, 0.9], 0.9, 'Thick-walled turned veined-marble mortar bowl paired with a curved double-ended pestle resting along the rim.'],
  ['starter', 'kitchen', 'Stainless Citrus Juicer', [0.8, 0.8], 0.8, 'Fluted reamer cone set over a perforated strainer saucer and pouring catch basin with looped side handle.'],
  ['starter', 'kitchen', 'Ceramic Ramen Bowl and Chopsticks', [1.0, 1.0], 0.8, 'Footed glazed stoneware noodle bowl with tapered flared lip and a pair of tapered wooden chopsticks resting across the rim.'],
  ['starter', 'kitchen', 'Glass Honey Dipper Jar', [0.8, 0.8], 1.0, 'Hexagonal glass honey jar with cork stopper and a turned beechwood grooved honey dipper resting at an angle.'],
  ['standard', 'kitchen', 'Lever Espresso Machine', [1.2, 1.2], 1.4, 'Compact chrome countertop lever espresso machine with cylindrical boiler dome, wood-handled pull lever, portafilter spout, and slatted drip tray.'],
  ['standard', 'kitchen', 'Stand Mixer with Steel Bowl', [1.3, 1.0], 1.3, 'Tilting-head kitchen stand mixer with rounded enamelled motor housing, brushed steel mixing bowl, speed lever, and wire whisk attachment.'],
  ['starter', 'lighting', 'Pleated Paper Table Lantern', [1.0, 1.0], 1.3, 'Ribbed origami-pleated rice-paper lantern shade hovering over three slender tapered oak tripod legs and a brass socket collar.'],
  ['starter', 'lighting', 'Storm Hurricane Oil Lantern', [0.9, 0.9], 1.4, 'Enamelled tin fuel fount, bulged glass chimney globe protected by curved wire guards, vented hood cap, and arched carrying bail.'],
  ['starter', 'lighting', 'Brass Chamber Candlestick', [0.9, 0.9], 1.0, 'Saucer-base spun brass candle holder with finger ring handle, flared drip bobeche, tapered beeswax pillar, and conical snuffer.'],
  ['standard', 'lighting', 'Articulated Architect Desk Lamp', [1.4, 1.0], 1.8, 'Weighted circular clamp base supporting twin spring-tensioned parallelogram arms, winged pivot joints, and a vented parabolic dome shade.'],
  ['standard', 'lighting', 'Mid-Century Tripod Floor Lamp', [1.4, 1.4], 2.4, 'Three slender brass-tipped walnut legs converging through a turned collar beneath a gently tapered linen drum shade and pull cord.'],
  ['showcase', 'lighting', 'Six-Arm Brass Chandelier', [2.0, 2.0], 1.8, 'Turned central brass column with six S-curved sweeping arms, glass tulip shades, ceiling canopy rose, and linked suspension chain.'],
  ['starter', 'tech', 'Mechanical Split-Flap Desk Clock', [1.1, 0.8], 0.9, 'Rounded retro-modern desk flip clock with recessed split-flap numeral tiles, side setting wheel, and angled aluminum stand.'],
  ['starter', 'tech', 'Studio Condenser Microphone', [0.9, 0.9], 1.4, 'Large-diaphragm broadcast microphone suspended inside an elastic ring shock mount on a weighted desktop pedestal with mesh grille head.'],
  ['starter', 'tech', 'Over-Ear Studio Headphones', [1.0, 1.0], 1.1, 'Padded stitched headband arching into pivoted brushed-metal yokes, cushioned earcups, and coiled cable plug on a curved wooden stand.'],
  ['starter', 'tech', 'Analog Pocket Compass', [0.8, 0.8], 0.6, 'Hinged brushed-brass pocket compass with open lid, graduated bezel ring, suspended diamond needle, and thumb sighting loop.'],
  ['standard', 'tech', 'Direct-Drive Vinyl Turntable', [1.6, 1.3], 1.0, 'Walnut plinth record player with strobed aluminum platter, grooved vinyl LP, S-curved counterweight tonearm, headshell, and pitch slider.'],
  ['standard', 'tech', 'Manual Portable Typewriter', [1.5, 1.5], 1.1, 'Sculpted enamelled-metal manual typewriter with stepped circular keybank, rubber platen roller, carriage return lever, and dual ribbon spools.'],
  ['standard', 'tech', 'Desktop Analog Oscilloscope', [1.4, 1.2], 1.2, 'Vented steel laboratory enclosure with hooded gridded CRT screen, rows of fluted rotary attenuator dials, BNC jacks, and carrying handle.'],
  ['showcase', 'tech', 'Brass Refracting Telescope on Tripod', [1.8, 1.8], 2.4, 'Long tapered polished-brass optical tube with dew shield, finder scope, rack-and-pinion focuser, alt-azimuth yoke, and splayed mahogany tripod.'],
  ['starter', 'furniture', 'Turned Wooden Milking Stool', [1.0, 1.0], 1.2, 'Thick circular dished ash seat supported by three angled lathe-turned splayed legs wedged cleanly through the seat face.'],
  ['starter', 'furniture', 'Spindle-Back Nursery Rocking Chair', [1.5, 1.6], 1.8, 'Curved wooden rockers supporting turned legs, contoured saddle seat, fanned dowel backrest spindles, and steam-bent crest rail.'],
  ['starter', 'furniture', 'Stacked Nested Side Tables', [1.3, 1.1], 1.2, 'Pair of bevelled walnut side tables with tapered cylindrical legs and subtle brass ferrules arranged in stepped nesting alignment.'],
  ['standard', 'furniture', 'Tufted Leather Club Armchair', [1.8, 1.8], 1.6, 'Rolled-arm leather club chair with deep seat cushion, curved back contour, brass nailhead trim accents, and turned hardwood bun feet.'],
  ['standard', 'furniture', 'Slatted Mid-Century Credenza', [2.4, 1.0], 1.4, 'Low walnut sideboard cabinet with sliding slatted tambour doors, recessed brass pulls, bevelled frame surround, and splayed tapered legs.'],
  ['standard', 'furniture', 'Drafting Architect Trestle Table', [2.2, 1.4], 1.8, 'A-frame timber trestle legs joined by pegged stretchers supporting an inclined drawing board with pencil ledge and brass tilt quadrants.'],
  ['showcase', 'furniture', 'Roll-Top Writing Desk', [2.2, 1.5], 2.0, 'Pedestal oak writing desk with curved slatted tambour hood, interior pigeonhole cubbies, brass drawer pulls, and moulded base plinth.'],
  ['starter', 'botanical', 'Fluted Terracotta Monstera Pot', [1.1, 1.1], 1.6, 'Vertical-ribbed clay planter on a matching saucer holding arched stems and fenestrated broad tropical leaves.'],
  ['starter', 'botanical', 'Glass Terrarium Wardian Dome', [1.0, 1.0], 1.4, 'Hexagonal faceted brass-framed glass botanical dome over a pebble-and-moss mound housing miniature ferns and succulents.'],
  ['starter', 'botanical', 'Hanging Macrame Planter Basket', [1.0, 1.0], 1.6, 'Glazed ceramic bowl cradled by knotted cords converging to a wooden ring with cascading trailing ivy vines.'],
  ['starter', 'botanical', 'Woven Rattan Vase with Pampas', [0.9, 0.9], 1.6, 'Tapered hourglass woven-reed floor vase filled with curved feathery seed plumes and eucalyptus branches.'],
  ['standard', 'botanical', 'Potted Fiddle-Leaf Fig Tree', [1.4, 1.4], 2.4, 'Hand-thrown speckled stoneware cylinder planter with branching woody trunk and broad veined undulating fiddle-shaped leaves.'],
  ['standard', 'botanical', 'Orchid Ceramic Boat Planter', [1.3, 0.9], 1.5, 'Glazed oval porcelain vessel holding moss, arching bamboo stakes, glossy basal leaves, and tiered moth orchid blooms.'],
  ['starter', 'music', 'Concert Ukulele on Stand', [0.9, 0.9], 1.5, 'Figure-eight koa-wood ukulele with rosette soundhole, fretted fingerboard, four geared tuning pegs, and folding wooden A-frame stand.'],
  ['starter', 'music', 'Brass Handbell with Turned Handle', [0.7, 0.7], 1.1, 'Flared spun-brass bell skirt with visible interior clapper bead, waist collar, and lathe-turned ebony grip handle.'],
  ['starter', 'music', 'Wooden Conga Hand Drum', [0.9, 0.9], 1.5, 'Barrel-stave curved mahogany drum body encircled by chrome tension hoops, tuning lugs, and taut parchment drumhead.'],
  ['standard', 'music', 'Acoustic Dreadnought Guitar on Stand', [1.2, 1.1], 1.9, 'Spruce-and-rosewood acoustic guitar with curved waist, bridge saddle, slotted rosette, headstock tuners, and padded floor stand.'],
  ['standard', 'music', 'Brass Bb Trumpet on Velvet Rest', [1.4, 0.8], 0.9, 'Looped brass tubing with flared exponential bell, three piston valve casings with pearl buttons, finger rings, and mouthpiece.'],
  ['standard', 'music', 'Violin and Bow on Display Cradle', [1.2, 0.9], 1.3, 'Carved spruce-top violin with F-holes, chinrest, tailpiece, scrolled pegbox, and horsehair bow resting diagonally on a display stand.'],
  ['showcase', 'music', 'Upright Studio Piano and Bench', [2.2, 1.4], 2.0, 'Polished walnut upright piano with curved cheek blocks, 88-key keyboard bed, music desk, brass pedals, and matching tufted bench.'],
  ['starter', 'tools', 'Wooden Carpenter Block Plane', [1.1, 0.6], 0.7, 'Contoured beechwood plane body with angled steel iron blade, brass adjustment wheel, front knob, and curved rear tote handle.'],
  ['starter', 'tools', 'Brass-Backed Dovetail Hand Saw', [1.3, 0.7], 0.7, 'Tapered steel saw plate stiffened by a folded brass spine and anchored with brass split-nuts into a sculpted pistol-grip handle.'],
  ['starter', 'tools', 'Forged Claw Hammer', [1.2, 0.6], 0.6, 'Curved hickory grip handle wedged into a drop-forged steel head with bell poll face and split curved nail-pulling claw.'],
  ['starter', 'tools', 'Machinist Brass Vernier Caliper', [1.2, 0.6], 0.5, 'Graduated steel beam with fixed and sliding measurement jaws, inside nibs, thumb roller, and knurled locking screw.'],
  ['starter', 'tools', 'Cast-Iron Bench Vise', [1.2, 0.9], 0.9, 'Swivel-base enamelled cast-iron workshop vise with serrated steel jaws, enclosed slide bar, anvil horn, and T-bar screw handle.'],
  ['standard', 'tools', 'Vintage Cast-Iron Sewing Machine', [1.6, 1.0], 1.3, 'Curved glossy black cast-iron harp arm with gold pinstripes, handwheel, tension dial, presser foot needle bar, and wooden base box.'],
  ['standard', 'tools', 'Benchtop Pillar Drill Press', [1.2, 1.2], 2.0, 'Slotted cast-iron base, vertical steel column, crank-adjustable work table, three-spoke quill feed handles, and hooded belt housing.'],
  ['starter', 'desk', 'Brass Terrestrial Table Globe', [1.0, 1.0], 1.4, 'Tilted meridian-ringed world globe on a lathe-turned walnut pedestal with stepped circular base and brass degree arc.'],
  ['starter', 'desk', 'Fountain Pen and Glass Inkwell', [0.9, 0.7], 0.7, 'Faceted cut-glass ink bottle with hinged brass cap paired with a tapered resin fountain pen and gold nib resting on a cradle.'],
  ['starter', 'desk', 'Turned Wooden Sand Hourglass', [0.7, 0.7], 1.1, 'Pinched double-bulb glass timer framed by four slender turned brass pillars between two chamfered walnut end caps.'],
  ['starter', 'desk', 'Brass Desk Magnifying Glass', [1.0, 0.7], 0.6, 'Thick convex lens clasped in a beaded brass bezel attached to a fluted turned ebony handle resting on a display block.'],
  ['starter', 'desk', 'Stacked Leather-Bound Volumes', [1.0, 0.9], 0.9, 'Four varied hardcover books with raised spine bands, bevelled boards, recessed page blocks, and a silk ribbon bookmark.'],
  ['standard', 'desk', 'Brass Armillary Sphere', [1.1, 1.1], 1.5, 'Nested calibrated equatorial, ecliptic, and meridian brass rings pierced by a polar arrow axis atop a stepped wooden plinth.'],
  ['standard', 'desk', 'Wooden Apothecary Drawer Chest', [1.5, 1.0], 1.3, 'Compact twelve-drawer walnut cabinet with brass label frames, curved cup pulls, dovetailed carcass, and moulded cornice top.'],
  ['starter', 'tabletop', 'Staunton Chess King and Queen Pair', [0.9, 0.7], 1.1, 'Two lathe-turned weighted boxwood and ebony tournament chess pieces with scalloped coronet, cross finial, and felted bases.'],
  ['starter', 'tabletop', 'Brass Balancing Bird Sculpture', [1.0, 0.9], 1.0, 'Swept-wing stylized brass bird poised by its beak tip on a tapered conical pedestal column.'],
  ['starter', 'tabletop', 'Carved Wooden Nested Matryoshka Trio', [1.1, 0.6], 1.0, 'Three graduated lathe-turned painted wooden nesting dolls standing in stepped scale with crisp waist seams.'],
  ['starter', 'tabletop', 'Ceramic Ramen Maneki-Neko Figurine', [0.8, 0.8], 1.1, 'Glazed porcelain seated beckoning cat with raised curved paw, collar bell, rounded ears, and sculpted cushion base.'],
  ['standard', 'tabletop', 'Wooden Folding Chessboard Set', [1.6, 1.6], 0.9, 'Inlaid walnut-and-maple hinged chessboard with bevelled border trim and twelve sculpted opening pieces arranged in play.'],
  ['standard', 'tabletop', 'Glass Ship in a Corked Bottle', [1.4, 0.8], 0.9, 'Horizontal green-tinted blown glass bottle resting on a carved oak cradle housing a three-masted rigged schooner miniature.'],
  ['starter', 'ceramics', 'Fluted Greek Amphora Vase', [0.9, 0.9], 1.5, 'Two-handled terracotta storage vessel with narrow footed base, swelling ovoid belly, tapered neck, and arched ribbon handles.'],
  ['starter', 'ceramics', 'Glazed Ginger Jar with Domed Lid', [0.9, 0.9], 1.3, 'Rounded cobalt-and-ivory porcelain temple jar with flared foot ring and domed cap crowned by a lotus bud finial.'],
  ['starter', 'ceramics', 'Stoneware Pitcher with Pinched Spout', [0.9, 0.9], 1.3, 'Wheel-thrown speckled clay water jug featuring thumb-rest strap handle, ribbed shoulder bands, and pinched pouring lip.'],
  ['starter', 'ceramics', 'Celadon Teacup and Saucer Set', [0.9, 0.9], 0.7, 'Delicate fluted jade-glazed porcelain teacup with looped ear handle seated on a recessed scalloped matching saucer.'],
  ['standard', 'ceramics', 'Tiered Ceramic Fruit Etagere', [1.1, 1.1], 1.5, 'Three graduated scalloped stoneware platters stacked along a turned brass central spindle with top ring handle.'],
  ['starter', 'instruments', 'Brass Sextant in Open Cradle', [1.1, 1.0], 1.0, 'Skeletal brass navigational arc with graduated limb, index mirror arm, horizon glass, sighting telescope, and wooden handle.'],
  ['starter', 'instruments', 'Laboratory Brass Balance Scale', [1.3, 0.8], 1.3, 'Pillar-mounted equal-arm apothecary beam scale with suspended chained brass weighing pans and stepped hardwood base.'],
  ['starter', 'instruments', 'Glass Barometer Weather Swan', [0.8, 0.8], 1.1, 'Swelling blown-glass storm barometer flask with slender upturned gooseneck spout seated on a turned wooden coaster.'],
  ['standard', 'instruments', 'Brass Compound Microscope', [1.0, 1.1], 1.6, 'Horseshoe cast-iron base, tilting limb, circular stage with clips, revolving nosepiece with three objective barrels, and focus wheels.'],
  ['standard', 'instruments', 'Mechanical Brass Orrery', [1.5, 1.5], 1.3, 'Geared brass sun-and-planet desktop model with central gilded sphere, stepped gear train, and angled planet arms on a walnut base.'],
  ['starter', 'transport', 'Classic Steel Racing Bicycle Wheel', [1.4, 0.5], 1.4, 'Deep-section alloy rim laced with crossed steel spokes to a flanged hub with cassette cogs and treaded road tire.'],
  ['starter', 'transport', 'Wooden Clinker-Built Rowboat Miniature', [1.8, 0.9], 0.8, 'Curved lapstrake timber hull with interior ribs, three thwarts, brass oarlocks, and a pair of resting sculpted wooden oars.'],
  ['starter', 'transport', 'Vintage Leather Aviator Helmet and Goggles', [1.0, 1.0], 1.1, 'Stitched panelled flight cap resting on a wooden headstand with split-lens brass-rimmed aviator goggles strapped across the brow.'],
  ['standard', 'transport', 'City Commuter Bicycle', [2.4, 1.0], 1.8, 'Diamond-frame steel commuter bicycle with spoked wheels, fenders, curved swept handlebars, sprung leather saddle, chainring, and rear rack.'],
  ['standard', 'transport', 'Classic Italian Motor Scooter', [2.2, 1.1], 1.7, 'Curved sheet-metal legshield scooter with round headlamp nacelle, stepped dual seat, side cowls, floorboard rails, and small spoked wheels.'],
  ['showcase', 'transport', 'Steam Locomotive Table Model', [2.6, 1.0], 1.4, 'Cylindrical brass-banded boiler, flared smokestack, steam dome, cowcatcher, flanged driving wheels with coupling rods, and windowed cab.'],
  ['starter', 'kitchen', 'Enamel Campfire Coffee Percolator', [0.9, 0.9], 1.1, 'Speckled cobalt enamelled steel camp pot with hinged lid, clear glass perk knob, riveted handle, and curved pouring spout.'],
  ['starter', 'kitchen', 'Woven Bread Banneton Basket', [1.0, 1.0], 0.7, 'Coiled cane proofing basket with spiral rattan ridges holding a scored crusty artisan sourdough boule.'],
  ['starter', 'furniture', 'Woven Ottoman Footstool', [1.2, 1.2], 0.9, 'Cylindrical ribbed woven-jute pouf cushion resting on four short tapered turned oak peg legs.'],
  ['starter', 'lighting', 'Mushroom Opalescent Glass Table Lamp', [0.9, 0.9], 1.2, 'Single continuous swirled blown-glass base flaring seamlessly into a wide domed opalescent mushroom shade.'],
  ['starter', 'tech', 'Retro Rotary Dial Desk Telephone', [1.1, 1.1], 1.0, 'Sculpted bakelite handset resting across twin cradle prongs above a sloped body with clear finger-wheel rotary dial.'],
  ['starter', 'botanical', 'Copper Long-Spout Watering Can', [1.3, 0.8], 1.1, 'Tapered spun-copper reservoir with half-hooded top splash guard, sweeping rear handle, and long slender angled spout with rose head.'],
  ['starter', 'music', 'Kalimba Thumb Piano', [0.8, 0.9], 0.6, 'Hollow chamfered mahogany soundbox with circular soundhole, hardwood pressure bridge, and seventeen staggered curved steel tines.'],
  ['starter', 'tools', 'Leather Tool Roll with Chisels', [1.3, 0.9], 0.5, 'Unfurled stitched canvas-and-leather workshop roll displaying five graduated turned-handle woodworking chisels in stitched pockets.'],
  ['starter', 'desk', 'Articulated Wooden Artist Manikin', [0.9, 0.9], 1.5, 'Ball-jointed beechwood figure drawing model posed mid-stride on a brass rod anchored to a circular turned wood stand.'],
  ['standard', 'tabletop', 'Kinetic Brass Newton Cradle', [1.3, 0.9], 1.2, 'Arched brushed-steel twin frames anchored to a bevelled walnut plinth suspending five polished chrome spheres on V-strings.'],
  ['standard', 'instruments', 'Brass Nautical Ship Telegraph', [1.1, 1.1], 2.0, 'Fluted pedestal engine-order telegraph column crowned by a dual-faced circular dial head and twin weighted brass lever handles.'],
  ['showcase', 'furniture', 'Grandfather Longcase Clock', [1.3, 1.1], 2.8, 'Moulded mahogany tallcase clock with arched broken-pediment hood, glazed pendulum waist door, brass moon-phase dial, and hanging weights.'],
];

function pad4(n) {
  return `o${String(n).padStart(4, '0')}`;
}

function buildItem(entry, idx) {
  const [tier, category, title, [fw, fd], maxH, summary] = entry;
  const id = pad4(idx + 1);
  const specBase = TIER_SPEC[tier];
  const isSeed = SEED_IDS.has(id);
  const tierLabel = tier.charAt(0).toUpperCase() + tier.slice(1);
  // Arrange 100 museum plinths in a tidy 10x10 sunlit gallery grid (3.4 m spacing)
  const col = idx % 10;
  const row = Math.floor(idx / 10);
  const x = Number(((col - 4.5) * 3.4).toFixed(2));
  const z = Number(((row - 4.5) * 3.4).toFixed(2));

  const spec = {
    category,
    tier,
    footprint_m: [fw, fd],
    max_height_m: maxH,
    street_placement: { position: [x, 0, z], rotation_y_deg: 0 },
    envelope: {
      min: [Number((-fw / 2).toFixed(3)), 0, Number((-fd / 2).toFixed(3))],
      max: [Number((fw / 2).toFixed(3)), maxH, Number((fd / 2).toFixed(3))],
    },
    limits: {
      max_files: 2,
      max_bytes: 2097152,
      max_vertices: specBase.max_triangles * 3,
      min_triangles: specBase.min_triangles,
      max_triangles: specBase.max_triangles,
      min_parts: specBase.min_parts,
      min_materials: specBase.min_materials,
      min_surface_area_m2: specBase.min_surface_area_m2,
      min_off_axis_area_share: specBase.min_off_axis_area_share,
      min_distinct_normals: specBase.min_distinct_normals,
      min_distance: specBase.min_distance,
    },
  };

  return {
    item_id: id,
    title,
    brief: [
      `${title} (${category}, ${tierLabel} tier, CC0-1.0 public domain).`,
      '',
      summary,
      '',
      `Sculpt in Blender and export a self-contained embedded glTF 2.0 bundle at parts/${id}/part.gltf plus parts/${id}/part.json (2 UTF-8 files, <= 2 MiB total). Ground the base at Y = 0 inside ${fw} m x ${fd} m x ${maxH} m.`,
      'Your name on the object you sculpted.',
    ].join('\n'),
    acceptance: [
      `1. Bundle contains only parts/${id}/part.gltf and parts/${id}/part.json (<= 2 MiB total, zero external URIs, licence CC0-1.0).`,
      `2. Grounded at Y = 0 inside ${fw} m x ${fd} m footprint and <= ${maxH} m height with zero floating disconnected islands.`,
      `3. Geometry clears ${specBase.min_triangles}..${specBase.max_triangles} triangles, >= ${specBase.min_parts} parts, >= ${specBase.min_materials} PBR materials, >= 15% off-axis curved/angled area, and >= ${specBase.min_distinct_normals} distinct face normals.`,
    ].join('\n'),
    slot_path: `parts/${id}`,
    slot_kind: 'bundle',
    check_kind: 'auto',
    points: specBase.points,
    depends_on: [],
    spec,
    detail: {
      summary,
      tier,
      effort: { ...specBase.effort, why: `Clean Blender silhouette with ${specBase.min_materials}+ PBR materials and curved/bevelled topology.` },
      preview: isSeed ? `thumbs/${id}.svg` : `thumbs/slot-${id}.svg`,
      needs: [
        `Embedded glTF 2.0 at parts/${id}/part.gltf + part.json (<= 2 MiB)`,
        `${specBase.min_triangles}–${specBase.max_triangles} triangles, >= ${specBase.min_materials} PBR materials`,
        `Grounded at Y = 0 inside ${fw} x ${fd} x ${maxH} m`,
        `CC0-1.0 public domain dedication`,
      ],
    },
  };
}

mkdirSync(ITEMS_DIR, { recursive: true });
let count = 0;
for (let i = 0; i < CATALOG.length; i++) {
  const item = buildItem(CATALOG[i], i);
  writeFileSync(join(ITEMS_DIR, `${item.item_id}.json`), `${JSON.stringify(item, null, 2)}\n`);
  count++;
}
console.log(`Generated ${count} object slots in desk/items/ (6 seeds + ${count - 6} open slots).`);
