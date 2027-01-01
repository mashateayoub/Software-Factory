"""All modules, in the order in which their tables are created."""
from .halls import model as halls
from .bookings import model as bookings
from .permits import model as permits
from .defects import model as defects
from .playgrounds import model as playgrounds
from .inspections import model as inspections
from .readers import model as readers
from .loans import model as loans
from .trees import model as trees
from .lights import model as lights
from .containers import model as containers
from .stalls import model as stalls
from .lost_items import model as lost_items
from .parking import model as parking
from .dogs import model as dogs
from .events import model as events
from .volunteers import model as volunteers
from .keys import model as keys

MODELS = [
    halls,
    bookings,
    permits,
    defects,
    playgrounds,
    inspections,
    readers,
    loans,
    trees,
    lights,
    containers,
    stalls,
    lost_items,
    parking,
    dogs,
    events,
    volunteers,
    keys,
]
