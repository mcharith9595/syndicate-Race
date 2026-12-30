use rapier3d::prelude::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SurfaceType {
    Tarmac,
    Curb,
    Ramp,
    Gravel,
    Grass,
}

impl SurfaceType {
    pub fn friction_scale(self) -> f32 {
        match self {
            SurfaceType::Tarmac => 1.00,
            SurfaceType::Curb   => 0.88,
            SurfaceType::Ramp   => 0.92,
            SurfaceType::Gravel => 0.62,
            SurfaceType::Grass  => 0.48,
        }
    }
}

pub struct WheelRig {
    pub knuckle_body: RigidBodyHandle,
    pub wheel_body: RigidBodyHandle,
    pub steer_joint: ImpulseJointHandle,
    pub spin_joint: ImpulseJointHandle,
    pub is_front: bool,
    pub rest_length: f32,
}

/// Builds a gavlig-style chained revolute wheel assembly:
/// Chassis -> [steer/suspension revolute] -> Knuckle -> [wheel spin revolute] -> Wheel
pub fn attach_chained_wheel(
    bodies: &mut RigidBodySet,
    colliders: &mut ColliderSet,
    joints: &mut ImpulseJointSet,
    chassis: RigidBodyHandle,
    anchor_local: Vector<Real>,
    wheel_radius: Real,
    wheel_width: Real,
    is_front: bool,
) -> WheelRig {
    let chassis_pos = *bodies[chassis].position();
    let wheel_world = chassis_pos.transform_point(&Point::from(anchor_local));

    let knuckle_body = bodies.insert(
        RigidBodyBuilder::dynamic()
            .translation(wheel_world.coords)
            .additional_mass(14.0)
            .can_sleep(false)
            .build(),
    );

    let wheel_body = bodies.insert(
        RigidBodyBuilder::dynamic()
            .translation(wheel_world.coords)
            .additional_mass(18.0)
            .can_sleep(false)
            .build(),
    );

    colliders.insert_with_parent(
        ColliderBuilder::cylinder(wheel_width * 0.5, wheel_radius)
            .rotation(vector![0.0, 0.0, std::f32::consts::FRAC_PI_2])
            .friction(0.0) // Pacejka handles all tire forces manually
            .build(),
        wheel_body,
        bodies,
    );

    // Steering / suspension pivot joint (Y axis)
    let steer_joint_data = RevoluteJointBuilder::new(Vector::y_axis())
        .local_anchor1(Point::from(anchor_local))
        .local_anchor2(Point::origin())
        .limits(if is_front { [-0.58, 0.58] } else { [0.0, 0.0] });
    let steer_joint = joints.insert(chassis, knuckle_body, steer_joint_data, true);

    // Wheel spin joint (X axis)
    let spin_joint_data = RevoluteJointBuilder::new(Vector::x_axis())
        .local_anchor1(Point::origin())
        .local_anchor2(Point::origin());
    let spin_joint = joints.insert(knuckle_body, wheel_body, spin_joint_data, true);

    WheelRig {
        knuckle_body,
        wheel_body,
        steer_joint,
        spin_joint,
        is_front,
        rest_length: 0.38,
    }
}

/// Surface-aware raycast downward from the wheel mount to detect curbs, ramps, and friction scale.
pub fn sample_surface_below(
    query_pipeline: &QueryPipeline,
    bodies: &RigidBodySet,
    colliders: &ColliderSet,
    origin: Point<Real>,
    max_dist: Real,
    exclude_chassis: RigidBodyHandle,
) -> Option<(Real, Vector<Real>, SurfaceType)> {
    let ray = Ray::new(origin, -Vector::y());
    let filter = QueryFilter::default().exclude_rigid_body(exclude_chassis);

    let (_handle, hit) = query_pipeline.cast_ray_and_get_normal(bodies, colliders, &ray, max_dist, true, filter)?;
    let slope_cos = hit.normal.dot(&Vector::y());

    let surface = if slope_cos < 0.90 && slope_cos > 0.55 {
        SurfaceType::Ramp
    } else if slope_cos < 0.985 {
        SurfaceType::Curb
    } else {
        SurfaceType::Tarmac
    };

    Some((hit.time_of_impact, hit.normal, surface))
}
